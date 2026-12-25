/**
 * Free, zero-API-key singing/lyric song recognizer engine.
 *
 * Combines NetEase Cloud Music dedicated full-text lyric search (`type=1006`) and
 * QQ Music dedicated lyric search (`search_type=7`) with multi-candidate transcript
 * cleanup, typo-tolerant sub-clause slicing, cross-platform confirmation scoring,
 * and automatic general-search fallback.
 */
import { httpFetch } from '@/utils/request'
import { eapiRequest } from '@/utils/musicSdk/wy/utils'
import { signRequest } from '@/utils/musicSdk/tx/utils'
import musicSdk from '@/utils/musicSdk'
import type { RecognizedTrack } from './types'

export interface LyricPlatformHit {
  source: 'wy' | 'tx'
  id: string
  wySongId?: string
  txSongMid?: string
  title: string
  artist: string
  album: string
  cover: string
  durationMs?: number
  lyricSnippet: string
  rank: number
  queryIndex: number
}

export interface LyricRecognitionResult {
  query: string
  queriesUsed: string[]
  tracks: RecognizedTrack[]
  usedFallbackSearch: boolean
  allErrored: boolean
  elapsedMs: number
  errors: string[]
}

const LEADING_FILLER_RE = /^(?:[嗯啊呃哦哎喂噢啦呀呐呢哈嘿哇]+[\s,，。!?！？]*)+/g
const TRAILING_FILLER_RE = /(?:[\s,，。!?！？]*[嗯啊呃哦哎喂噢啦呀呐呢哈嘿哇]+)+$/g
const METADATA_LINE_RE =
  /^(?:作?词|作?曲|编曲|制作人?|混音|母带|录音|和声|吉他|贝斯|鼓|弦乐|监制|出品|发行|统筹|策划|企划|文案|封面|OP|SP|Lyricist|Composer|Arranger)\s*[:：]/i
const NON_ORIGINAL_RE =
  /\b(?:dj|remix|live|cover|demo|mashup|edit|sped\s*up|slowed)\b|翻唱|伴奏|纯音乐|铃声|现场版?|加快|加速|降调|升调|戏腔|吉他版|钢琴版|唢呐版|片段|完整版/i
const COMPILATION_ALBUM_RE =
  /情歌\d*|精选|热歌|抖音|网络红歌|爱在飞翔|伤感|合集|合辑|流行金曲|华语经典|排行榜/i

const normalizeForCompare = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[\s\-_'".,!?·/、:：;；()（）[\]【】《》~～`´’‘“”]+/g, '')

const normalizeTitleToken = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, '')
    .replace(/[\s\-_'".,!?·/、:：;；《》]+/g, '')

const toHttpsUrl = (url?: string): string => {
  const raw = String(url || '').trim()
  if (!raw) return ''
  return raw.replace(/^http:\/\//i, 'https://')
}

/**
 * Clean raw speech recognition text into a lyric-friendly query string.
 */
export const cleanLyricTranscript = (raw: string): string => {
  let text = String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[’´`]/g, "'")
    .replace(/[，。！？、；：“”‘（）《》【】,.!?;:"()[\]{}~～·—\-_]+/g, ' ')
    // Strip standalone quotes while preserving contractions like don't / I'm
    .replace(/(^|\s)'+|'+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const stripped = text.replace(LEADING_FILLER_RE, '').replace(TRAILING_FILLER_RE, '').trim()
  if (normalizeForCompare(stripped).length >= 2) {
    text = stripped
  }
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Expand speech candidates into up to 3 high-value lyric queries.
 * Long transcripts (>= 14 chars) are sliced into halves so a single misheard
 * syllable in one clause never blocks the rest of the phrase from matching.
 */
export const buildLyricSearchQueries = (candidates: string[]): string[] => {
  const cleaned: string[] = []
  const seen = new Set<string>()

  const pushUnique = (q: string) => {
    const trimmed = q.trim()
    const compact = normalizeForCompare(trimmed)
    if (compact.length < 2 || seen.has(compact)) return
    seen.add(compact)
    cleaned.push(trimmed)
  }

  for (const item of candidates || []) {
    const c = cleanLyricTranscript(item)
    if (c) pushUnique(c)
    if (cleaned.length >= 3) break
  }

  if (!cleaned.length) return []

  const primary = cleaned[0]
  const compactPrimary = normalizeForCompare(primary)
  const queries: string[] = [primary]

  // If multiple distinct speech hypotheses exist, include the runner-up
  if (cleaned.length >= 2) {
    queries.push(cleaned[1])
  }

  // If the primary phrase is long, add focused sub-clauses for typo resilience
  if (compactPrimary.length >= 14 && queries.length < 3) {
    const words = primary.split(' ').filter((w) => normalizeForCompare(w).length >= 2)
    if (words.length >= 2) {
      const mid = Math.ceil(words.length / 2)
      const firstHalf = words.slice(0, mid).join(' ')
      const secondHalf = words.slice(mid).join(' ')
      for (const part of [firstHalf, secondHalf]) {
        const key = normalizeForCompare(part)
        if (key.length >= 4 && !queries.some((q) => normalizeForCompare(q) === key)) {
          queries.push(part)
          if (queries.length >= 3) break
        }
      }
    } else {
      const sliceLen = Math.min(9, Math.max(6, Math.floor(compactPrimary.length * 0.55)))
      const head = compactPrimary.slice(0, sliceLen)
      const tail = compactPrimary.slice(-sliceLen)
      for (const part of [head, tail]) {
        if (part.length >= 4 && !queries.some((q) => normalizeForCompare(q) === part)) {
          queries.push(part)
          if (queries.length >= 3) break
        }
      }
    }
  } else if (cleaned.length >= 3 && queries.length < 3) {
    queries.push(cleaned[2])
  }

  return queries.slice(0, 3)
}

/**
 * Compute character-bigram + longest-common-subsequence similarity in [0, 1]
 * between the user's sung query and a candidate lyric snippet.
 * Using subsequence instead of contiguous substring preserves high scores
 * when 1-2 middle characters are misheard by speech recognition.
 */
export const computeLyricSimilarity = (query: string, snippet: string): number => {
  const q = normalizeForCompare(query).slice(0, 64)
  const s = normalizeForCompare(snippet).slice(0, 128)
  if (!q || !s) return 0
  if (s.includes(q)) return 1

  // 1. Longest common subsequence ratio against query length (resilient to middle-char typos)
  const prev = new Int16Array(s.length + 1)
  const curr = new Int16Array(s.length + 1)
  for (let i = 1; i <= q.length; i++) {
    const qc = q.charCodeAt(i - 1)
    curr[0] = 0
    for (let j = 1; j <= s.length; j++) {
      if (qc === s.charCodeAt(j - 1)) {
        curr[j] = prev[j - 1] + 1
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1]
      }
    }
    prev.set(curr)
  }
  const lcsRatio = prev[s.length] / q.length

  // 2. Character bigram recall (rewards adjacent character order)
  if (q.length < 2 || s.length < 2) return lcsRatio
  const snippetBigrams = new Set<string>()
  for (let i = 0; i < s.length - 1; i++) {
    snippetBigrams.add(s.slice(i, i + 2))
  }
  let bigramHits = 0
  const totalBigrams = q.length - 1
  for (let i = 0; i < totalBigrams; i++) {
    if (snippetBigrams.has(q.slice(i, i + 2))) bigramHits++
  }
  const bigramRecall = bigramHits / totalBigrams

  return Math.min(1, lcsRatio * 0.55 + bigramRecall * 0.45)
}

/**
 * Pick the cleanest 1-2 matched lyric lines from raw platform lyric snippets.
 */
export const extractCleanLyricSnippet = (rawLines: string[], query: string): string => {
  const cleanedLines: string[] = []
  for (const raw of rawLines || []) {
    const stripped = String(raw || '')
      .replace(/<[^>]*>/g, '')
      .replace(/\\n/g, '\n')
    for (const part of stripped.split(/\r?\n/)) {
      const line = part.replace(/\s+/g, ' ').trim()
      if (!line) continue
      if (METADATA_LINE_RE.test(line)) continue
      if (/^\[[^\]]+\]$/.test(line)) continue
      cleanedLines.push(line)
    }
  }
  if (!cleanedLines.length) return ''

  let bestIdx = 0
  let bestSim = -1
  for (let i = 0; i < cleanedLines.length; i++) {
    const sim = computeLyricSimilarity(query, cleanedLines[i])
    if (sim > bestSim) {
      bestSim = sim
      bestIdx = i
    }
  }

  const picked = [cleanedLines[bestIdx]]
  if (bestIdx + 1 < cleanedLines.length && picked[0].length < 26) {
    const nextLine = cleanedLines[bestIdx + 1]
    if (nextLine && nextLine !== picked[0]) {
      picked.push(nextLine)
    }
  }
  return picked.join(' / ').slice(0, 90)
}

const parseJsonBody = (body: any): any => {
  if (typeof body !== 'string') return body
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

export const searchNetEaseByLyric = async (
  query: string,
  queryIndex = 0,
  timeoutMs = 6500
): Promise<LyricPlatformHit[]> => {
  let parsedBody: any = null
  let primaryErr: unknown = null

  // 1. Prefer NetEase encrypted EAPI channel (stronger anti-risk resilience on mobile networks)
  if (typeof eapiRequest === 'function') {
    try {
      const eapiRes: any = await Promise.race([
        eapiRequest('/api/cloudsearch/pc', {
          s: query,
          type: 1006,
          limit: 10,
          total: true,
          offset: 0,
        }).promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('NetEase EAPI lyric search timeout')), timeoutMs)
        ),
      ])
      const body = parseJsonBody(eapiRes?.body)
      if (eapiRes?.statusCode === 200 && body && body.code === 200) {
        parsedBody = body
      } else {
        primaryErr = new Error(`NetEase EAPI lyric search failed (${eapiRes?.statusCode ?? 0}/${body?.code ?? 'unknown'})`)
      }
    } catch (err) {
      primaryErr = err
    }
  }

  // 2. Fallback to direct public cloudsearch endpoint if EAPI failed
  if (!parsedBody) {
    const req = httpFetch('https://music.163.com/api/cloudsearch/pc', {
      method: 'post',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://music.163.com/',
      },
      form: {
        s: query,
        type: '1006',
        limit: '10',
        offset: '0',
        total: 'true',
      },
    })

    const { statusCode, body } = (await req.promise) as { statusCode: number; body: any }
    parsedBody = parseJsonBody(body)
    if (statusCode !== 200 || !parsedBody || parsedBody.code !== 200) {
      throw (
        primaryErr instanceof Error
          ? primaryErr
          : new Error(`NetEase lyric search failed (${statusCode}/${parsedBody?.code ?? 'unknown'})`)
      )
    }
  }

  const songs = Array.isArray(parsedBody?.result?.songs) ? parsedBody.result.songs : []
  const hits: LyricPlatformHit[] = []
  for (let i = 0; i < songs.length; i++) {
    const s = songs[i]
    if (!s || !s.id || !s.name) continue
    const arList = Array.isArray(s.ar) ? s.ar : Array.isArray(s.artists) ? s.artists : []
    const artist =
      arList
        .map((a: any) => String(a?.name || '').trim())
        .filter(Boolean)
        .join('、') || '未知歌手'
    const album = String(s.al?.name || s.album?.name || '').trim()
    const cover = toHttpsUrl(s.al?.picUrl || s.album?.picUrl)
    const rawLyrics = Array.isArray(s.lyrics) ? s.lyrics : []
    const snippet = extractCleanLyricSnippet(rawLyrics, query)

    hits.push({
      source: 'wy',
      id: `wy_${s.id}`,
      wySongId: String(s.id),
      title: String(s.name).trim(),
      artist,
      album,
      cover,
      durationMs: Number(s.dt || s.duration) || undefined,
      lyricSnippet: snippet,
      rank: i,
      queryIndex,
    })
  }
  return hits
}

export const searchQQByLyric = async (
  query: string,
  queryIndex = 0,
  timeoutMs = 6500
): Promise<LyricPlatformHit[]> => {
  const payload = {
    comm: {
      ct: '11',
      cv: '14090508',
      v: '14090508',
      tmeAppID: 'qqmusic',
      phonetype: 'EBG-AN10',
      deviceScore: '553.47',
      devicelevel: '50',
      newdevicelevel: '20',
      rom: 'HuaWei/EMOTION/EmotionUI_14.2.0',
      os_ver: '12',
      OpenUDID: '0',
      OpenUDID2: '0',
      QIMEI36: '0',
      udid: '0',
      chid: '0',
      aid: '0',
      oaid: '0',
      taid: '0',
      tid: '0',
      wid: '0',
      uid: '0',
      sid: '0',
      modeSwitch: '6',
      teenMode: '0',
      ui_mode: '2',
      nettype: '1020',
      v4ip: '',
    },
    req: {
      module: 'music.search.SearchCgiService',
      method: 'DoSearchForQQMusicMobile',
      param: {
        search_type: 7,
        searchid: String(Math.floor(Math.random() * 1e15)),
        query,
        page_num: 1,
        num_per_page: 10,
        highlight: 0,
        nqc_flag: 0,
        multi_zhida: 0,
        cat: 2,
        grp: 1,
        sin: 0,
        sem: 0,
      },
    },
  }

  const res: any = await Promise.race([
    signRequest(payload),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('QQ lyric search timeout')), timeoutMs)
    ),
  ])

  const body = res?.body
  if (!body || body.code !== 0 || body.req?.code !== 0) {
    throw new Error(`QQ lyric search failed (${body?.code ?? 'unknown'}/${body?.req?.code ?? 'unknown'})`)
  }

  const rawList =
    body.req?.data?.body?.item_song ??
    body.req?.data?.body?.song?.list ??
    []
  if (!Array.isArray(rawList)) return []

  const hits: LyricPlatformHit[] = []
  for (let i = 0; i < rawList.length; i++) {
    const s = rawList[i]
    const title = String(s?.title || s?.name || '').trim()
    const mid = String(s?.mid || '').trim()
    if (!title || !mid) continue

    const singers = Array.isArray(s.singer) ? s.singer : []
    const artist =
      singers
        .map((a: any) => String(a?.name || '').trim())
        .filter(Boolean)
        .join('、') || '未知歌手'
    const albumName = String(s.album?.name || '').trim()
    const albumMid = String(s.album?.mid || '').trim()
    const cover =
      albumMid && albumMid !== '空'
        ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
        : singers[0]?.mid
          ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${singers[0].mid}.jpg`
          : ''

    const snippetSource = s.lyric ? [String(s.lyric)] : s.content ? [String(s.content)] : []
    const snippet = extractCleanLyricSnippet(snippetSource, query)
    const intervalSec = Number(s.interval) || 0

    hits.push({
      source: 'tx',
      id: `tx_${mid}`,
      txSongMid: mid,
      title,
      artist,
      album: albumName,
      cover,
      durationMs: intervalSec > 0 ? intervalSec * 1000 : undefined,
      lyricSnippet: snippet,
      rank: i,
      queryIndex,
    })
  }
  return hits
}

interface AggregatedCandidate {
  title: string
  artist: string
  album: string
  cover: string
  durationMs?: number
  lyricSnippet: string
  wySongId?: string
  txSongMid?: string
  sources: Set<'wy' | 'tx'>
  queryIndices: Set<number>
  bestRank: number
  bestSim: number
  hitCount: number
  rawScore: number
}

const isCompilationAlbum = (album: string): boolean => COMPILATION_ALBUM_RE.test(String(album || ''))

/**
 * Deduplicate, cross-platform fuse, and rank lyric matches from NetEase & QQ Music.
 */
export const mergeAndScoreLyricMatches = (
  hits: LyricPlatformHit[],
  primaryQuery: string,
  now = Date.now()
): RecognizedTrack[] => {
  if (!hits.length) return []

  const groups = new Map<string, AggregatedCandidate>()

  for (const hit of hits) {
    const titleKey = normalizeTitleToken(hit.title) || normalizeForCompare(hit.title)
    if (!titleKey) continue
    const primaryArtist =
      String(hit.artist || '')
        .toLowerCase()
        .split(/[/、,&，]+/)
        .map((s) => normalizeForCompare(s))
        .filter(Boolean)[0] || ''
    const key = `${titleKey}::${primaryArtist}`
    const sim = computeLyricSimilarity(primaryQuery, hit.lyricSnippet)
    const rankWeight = Math.max(4, 34 - hit.rank * 3.2) * (hit.queryIndex === 0 ? 1 : 0.78)

    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, {
        title: hit.title,
        artist: hit.artist,
        album: hit.album,
        cover: hit.cover,
        durationMs: hit.durationMs,
        lyricSnippet: hit.lyricSnippet,
        wySongId: hit.wySongId,
        txSongMid: hit.txSongMid,
        sources: new Set([hit.source]),
        queryIndices: new Set([hit.queryIndex]),
        bestRank: hit.rank,
        bestSim: sim,
        hitCount: 1,
        rawScore: rankWeight,
      })
    } else {
      existing.sources.add(hit.source)
      existing.queryIndices.add(hit.queryIndex)
      existing.hitCount += 1
      existing.bestRank = Math.min(existing.bestRank, hit.rank)
      if (!existing.wySongId && hit.wySongId) existing.wySongId = hit.wySongId
      if (!existing.txSongMid && hit.txSongMid) existing.txSongMid = hit.txSongMid
      if (!existing.durationMs && hit.durationMs) existing.durationMs = hit.durationMs

      // Prefer non-compilation album name & cover over generic compilation albums
      if (
        hit.album &&
        (!existing.album || (isCompilationAlbum(existing.album) && !isCompilationAlbum(hit.album)))
      ) {
        existing.album = hit.album
        if (hit.cover) existing.cover = hit.cover
      } else if (!existing.cover && hit.cover) {
        existing.cover = hit.cover
      }

      // Prefer cleaner base title without noisy bracket tags
      if (hit.title.length < existing.title.length && !NON_ORIGINAL_RE.test(hit.title)) {
        existing.title = hit.title
      }

      if (sim > existing.bestSim || (!existing.lyricSnippet && hit.lyricSnippet)) {
        existing.bestSim = Math.max(existing.bestSim, sim)
        if (hit.lyricSnippet) existing.lyricSnippet = hit.lyricSnippet
      }

      // Accumulate diminishing bonus for additional rank confirmations
      existing.rawScore = Math.max(existing.rawScore, rankWeight) + Math.min(10, rankWeight * 0.25)
    }
  }

  const scored = Array.from(groups.values()).map((g) => {
    let total = g.rawScore
    // Big boost when both NetEase and QQ Music independently confirm the same song
    if (g.sources.size >= 2) total += 28
    // Bonus for hitting across multiple transcript slices / hypotheses
    if (g.queryIndices.size >= 2) total += Math.min(12, (g.queryIndices.size - 1) * 6)
    // Lyric textual match fidelity
    total += g.bestSim * 24
    // Mild preference for studio originals over DJ / Remix / Cover unless query mentions them
    if (NON_ORIGINAL_RE.test(g.title) && !NON_ORIGINAL_RE.test(primaryQuery)) {
      total -= 16
    }
    if (isCompilationAlbum(g.album)) {
      total -= 3
    }
    return { g, total }
  })

  scored.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total
    return a.g.bestRank - b.g.bestRank
  })

  const maxTotal = scored[0]?.total || 1
  return scored.slice(0, 6).map(({ g, total }, idx) => {
    const normalizedScore =
      idx === 0
        ? Math.min(0.99, Math.max(0.74, 0.72 + Math.min(0.27, total / 110)))
        : Math.min(0.96, Math.max(0.55, (total / Math.max(1, maxTotal)) * 0.92))

    const matchedSources = Array.from(g.sources) as Array<'wy' | 'tx'>
    const id = g.wySongId
      ? `lyric_wy_${g.wySongId}`
      : g.txSongMid
        ? `lyric_tx_${g.txSongMid}`
        : `lyric_${idx}_${normalizeTitleToken(g.title)}`

    return {
      id,
      title: g.title,
      artist: g.artist,
      album: g.album,
      cover: g.cover,
      durationMs: g.durationMs,
      lyricSnippet: g.lyricSnippet || undefined,
      engine: 'lyric' as const,
      score: Math.round(normalizedScore * 100) / 100,
      wySongId: g.wySongId,
      txSongMid: g.txSongMid,
      matchedSources,
      recognizedAt: now,
    }
  })
}

const fallbackStandardSongSearch = async (query: string, now: number): Promise<RecognizedTrack[]> => {
  const sources: Array<'wy' | 'tx'> = ['wy', 'tx']
  const lists = await Promise.all(
    sources.map(async (source) => {
      try {
        const res = await (musicSdk as any)[source]?.musicSearch?.search(query, 1, 5, 0, {
          enableSerpApi: false,
        })
        const items = Array.isArray(res?.list) ? res.list : []
        return items.map((item: any, rank: number): LyricPlatformHit => ({
          source,
          id: `${source}_${item.songmid || item.id || rank}`,
          wySongId: source === 'wy' ? String(item.songmid || item.meta?.songId || '') || undefined : undefined,
          txSongMid: source === 'tx' ? String(item.songmid || '') || undefined : undefined,
          title: String(item.name || '').trim(),
          artist: String(item.singer || '未知歌手').trim(),
          album: String(item.albumName || '').trim(),
          cover: toHttpsUrl(item.img),
          lyricSnippet: '',
          rank,
          queryIndex: 0,
        }))
      } catch {
        return [] as LyricPlatformHit[]
      }
    })
  )
  return mergeAndScoreLyricMatches(lists.flat(), query, now)
}

/**
 * Recognize songs from one or more speech/typed lyric candidates using
 * concurrent NetEase + QQ Music dedicated full-text lyric search.
 */
export const recognizeByLyrics = async (
  candidates: string[],
  timeoutMs = 6500
): Promise<LyricRecognitionResult> => {
  const start = Date.now()
  const queries = buildLyricSearchQueries(candidates)
  if (!queries.length) {
    return {
      query: '',
      queriesUsed: [],
      tracks: [],
      usedFallbackSearch: false,
      allErrored: false,
      elapsedMs: Date.now() - start,
      errors: [],
    }
  }

  const primaryQuery = queries[0]
  const errors: string[] = []
  let succeededCount = 0
  const tasks: Array<Promise<LyricPlatformHit[]>> = []

  queries.forEach((q, qIdx) => {
    tasks.push(
      searchNetEaseByLyric(q, qIdx, timeoutMs)
        .then((hits) => {
          succeededCount += 1
          return hits
        })
        .catch((err: any) => {
          errors.push(`网易云: ${err?.message || String(err)}`)
          return []
        })
    )
    tasks.push(
      searchQQByLyric(q, qIdx, timeoutMs)
        .then((hits) => {
          succeededCount += 1
          return hits
        })
        .catch((err: any) => {
          errors.push(`QQ音乐: ${err?.message || String(err)}`)
          return []
        })
    )
  })

  const settled = await Promise.all(tasks)
  const allHits = settled.flat()
  const now = Date.now()
  let tracks = mergeAndScoreLyricMatches(allHits, primaryQuery, now)
  let usedFallbackSearch = false

  if (!tracks.length) {
    tracks = await fallbackStandardSongSearch(primaryQuery, now)
    usedFallbackSearch = tracks.length > 0
  }

  return {
    query: primaryQuery,
    queriesUsed: queries,
    tracks,
    usedFallbackSearch,
    allErrored: !tracks.length && succeededCount === 0 && errors.length > 0,
    elapsedMs: Date.now() - start,
    errors,
  }
}
