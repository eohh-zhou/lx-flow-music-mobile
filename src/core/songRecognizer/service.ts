import musicSdk from '@/utils/musicSdk'
import { toNewMusicInfo } from '@/utils'
import { recognizeWithNetEase } from './neteaseEngine'
import { recognizeWithShazam } from './shazamEngine'
import type {
  EngineAttemptResult,
  RecognitionEngineId,
  RecognitionEngineMode,
  RecognizedTrack,
} from './types'

export const RECOGNITION_STAGE_MS = [3000, 5800, 9000, 12800] as const

export const formatOffsetTime = (seconds?: number): string => {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return ''
  const s = Math.floor(seconds)
  const mins = Math.floor(s / 60)
  const secs = s % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

const normalizeTitleToken = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, '')
    .replace(/[\s\-_'".,!?·/、:：;；]+/g, '')

const normalizeFullText = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .replace(/[\s\-_'".,!?·/、:：;；()（）[\]【】]+/g, '')

/**
 * Merge and deduplicate tracks returned by NetEase and Shazam.
 * Cross-engine confirmation boosts confidence and enriches missing cover/lyrics/offset fields.
 */
export const mergeRecognizedTracks = (tracks: RecognizedTrack[]): RecognizedTrack[] => {
  if (!tracks.length) return []
  const merged: RecognizedTrack[] = []
  const indexByKey = new Map<string, number>()

  for (const item of tracks) {
    const titleKey = normalizeTitleToken(item.title) || normalizeFullText(item.title)
    const artistTokens = String(item.artist || '')
      .toLowerCase()
      .split(/[/、,&，]+/)
      .map((s) => normalizeFullText(s))
      .filter(Boolean)
    const primaryArtist = artistTokens[0] || ''
    const dedupeKey = `${titleKey}::${primaryArtist}`

    let existingIdx = indexByKey.get(dedupeKey)
    if (existingIdx == null) {
      // Fallback: match by identical base title across engines (e.g. English vs Chinese artist spelling)
      existingIdx = merged.findIndex(
        (m) =>
          m.engine !== item.engine &&
          normalizeTitleToken(m.title) === titleKey &&
          titleKey.length >= 2
      )
    }

    if (existingIdx != null && existingIdx >= 0) {
      const existing = merged[existingIdx]
      const preferNewPrimary = item.engine === 'netease' && existing.engine !== 'netease'
      const primary = preferNewPrimary ? item : existing
      const secondary = preferNewPrimary ? existing : item
      merged[existingIdx] = {
        ...primary,
        cover: primary.cover || secondary.cover,
        album: primary.album || secondary.album,
        releaseYear: primary.releaseYear || secondary.releaseYear,
        offsetSeconds: primary.offsetSeconds ?? secondary.offsetSeconds,
        lyricSnippet: primary.lyricSnippet || secondary.lyricSnippet,
        wySongId: primary.wySongId || secondary.wySongId,
        shazamKey: primary.shazamKey || secondary.shazamKey,
        score: Math.min(0.99, Math.max(primary.score, secondary.score) + 0.05),
      }
      indexByKey.set(dedupeKey, existingIdx)
    } else {
      indexByKey.set(dedupeKey, merged.length)
      merged.push({ ...item })
    }
  }

  return merged
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (a.engine !== b.engine) return a.engine === 'netease' ? -1 : 1
      return 0
    })
    .slice(0, 6)
}

export const getEnginesForMode = (mode: RecognitionEngineMode): RecognitionEngineId[] => {
  if (mode === 'netease') return ['netease']
  if (mode === 'shazam') return ['shazam']
  return ['netease', 'shazam']
}

/**
 * Run active recognition engines concurrently on a 16 kHz mono Int16 PCM snapshot.
 */
export const recognizePcmDualEngine = async (
  samples16k: Int16Array,
  mode: RecognitionEngineMode = 'dual'
): Promise<{
  tracks: RecognizedTrack[]
  attempts: EngineAttemptResult[]
}> => {
  const engines = getEnginesForMode(mode)
  const runOne = async (engine: RecognitionEngineId): Promise<EngineAttemptResult> => {
    const start = Date.now()
    try {
      const tracks =
        engine === 'netease'
          ? await recognizeWithNetEase(samples16k, 7500)
          : await recognizeWithShazam(samples16k, 6500)
      return { engine, tracks, elapsedMs: Date.now() - start }
    } catch (err: any) {
      return {
        engine,
        tracks: [],
        error: err?.message || String(err),
        elapsedMs: Date.now() - start,
      }
    }
  }

  if (engines.length === 1) {
    const single = await runOne(engines[0])
    return {
      tracks: mergeRecognizedTracks(single.tracks),
      attempts: [single],
    }
  }

  // Dual mode: start both concurrently; once NetEase hits, wait at most 650ms for Shazam
  const neteasePromise = runOne('netease')
  const shazamPromise = runOne('shazam')

  const neteaseRes = await neteasePromise
  let shazamRes: EngineAttemptResult | null = null
  if (neteaseRes.tracks.length > 0) {
    shazamRes = await Promise.race<EngineAttemptResult | null>([
      shazamPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 650)),
    ])
  } else {
    shazamRes = await shazamPromise
  }

  const settled: EngineAttemptResult[] = shazamRes ? [neteaseRes, shazamRes] : [neteaseRes]
  const allTracks: RecognizedTrack[] = []
  for (const attempt of settled) {
    if (attempt.tracks.length) allTracks.push(...attempt.tracks)
  }

  return {
    tracks: mergeRecognizedTracks(allTracks),
    attempts: settled,
  }
}

/**
 * Score how closely a candidate online track matches a recognized title/artist.
 */
export const scoreOnlineTrackMatch = (
  recognized: Pick<RecognizedTrack, 'title' | 'artist' | 'album'>,
  candidate: { name?: string; singer?: string; albumName?: string; meta?: { albumName?: string } }
): number => {
  const recTitleFull = normalizeFullText(recognized.title)
  const recTitleBase = normalizeTitleToken(recognized.title)
  const candTitleFull = normalizeFullText(candidate.name || '')
  const candTitleBase = normalizeTitleToken(candidate.name || '')

  let score = 0
  if (candTitleFull && candTitleFull === recTitleFull) score += 60
  else if (candTitleBase && recTitleBase && candTitleBase === recTitleBase) score += 48
  else if (
    candTitleBase &&
    recTitleBase &&
    (candTitleBase.includes(recTitleBase) || recTitleBase.includes(candTitleBase))
  ) {
    score += 30
  }

  const recArtists = String(recognized.artist || '')
    .split(/[/、,&，]+/)
    .map((s) => normalizeFullText(s))
    .filter(Boolean)
  const candSinger = normalizeFullText(candidate.singer || '')
  if (candSinger && recArtists.length) {
    const hits = recArtists.filter((a) => a.length > 0 && candSinger.includes(a)).length
    if (hits > 0) score += Math.min(35, hits * 25)
  }

  const recAlbum = normalizeFullText(recognized.album || '')
  const candAlbum = normalizeFullText(candidate.albumName || candidate.meta?.albumName || '')
  if (recAlbum && candAlbum && (candAlbum === recAlbum || candAlbum.includes(recAlbum))) {
    score += 10
  }

  // Slightly penalize DJ/cover/karaoke variants unless recognized title itself mentions them
  const rawName = String(candidate.name || '').toLowerCase()
  const rawRec = String(recognized.title || '').toLowerCase()
  if (/dj|翻唱|伴奏|纯音乐|remix/i.test(rawName) && !/dj|翻唱|伴奏|纯音乐|remix/i.test(rawRec)) {
    score -= 18
  }

  return score
}

/**
 * Resolve a recognized track into a playable `LX.Music.MusicInfoOnline` using built-in sources.
 */
export const resolvePlayableMusic = async (
  recognized: RecognizedTrack
): Promise<LX.Music.MusicInfoOnline | null> => {
  // 1. Direct lookup via NetEase songId when available
  if (recognized.wySongId && /^\d+$/.test(recognized.wySongId)) {
    try {
      const detail = await (musicSdk as any).wy?.musicDetail?.getList([recognized.wySongId])
      const first = detail?.list?.[0]
      if (first) {
        return toNewMusicInfo(first) as LX.Music.MusicInfoOnline
      }
    } catch {
      // Fall through to multi-source search
    }
  }

  // 2. Concurrent multi-source search across built-in platforms
  const query = `${recognized.title} ${recognized.artist === '未知歌手' ? '' : recognized.artist}`.trim()
  if (!query) return null

  const preferredSources: LX.OnlineSource[] = recognized.txSongMid
    ? ['tx', 'wy', 'kw', 'kg']
    : ['wy', 'tx', 'kw', 'kg']
  const results = await Promise.all(
    preferredSources.map(async (source) => {
      try {
        const res = await (musicSdk as any)[source]?.musicSearch?.search(query, 1, 8, 0, {
          enableSerpApi: false,
        })
        const list = Array.isArray(res?.list) ? res.list : []
        return list.map((raw: any) => toNewMusicInfo(raw) as LX.Music.MusicInfoOnline)
      } catch {
        return [] as LX.Music.MusicInfoOnline[]
      }
    })
  )

  const candidates = results.flat().filter((item) => item && item.id && item.name)
  if (!candidates.length) return null

  if (recognized.txSongMid) {
    const exactTx = candidates.find(
      (cand) =>
        cand.source === 'tx' &&
        (String(cand.meta?.songId || '') === recognized.txSongMid ||
          String((cand as any).songmid || '') === recognized.txSongMid ||
          String(cand.id || '').endsWith(recognized.txSongMid!))
    )
    if (exactTx) return exactTx
  }

  let best: LX.Music.MusicInfoOnline = candidates[0]
  let bestScore = -999
  for (const cand of candidates) {
    const s = scoreOnlineTrackMatch(recognized, cand)
    if (s > bestScore) {
      bestScore = s
      best = cand
    }
  }
  return best
}
