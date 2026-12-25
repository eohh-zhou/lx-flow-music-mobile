import { getData, removeData, saveData } from '@/plugins/storage'
import { getMusicUrl as getStoreMusicUrl } from '@/utils/data'
import { isCached as isPlayerUrlCached } from '@/plugins/player/utils'
import { isSuspiciousCrossPlatformAudioUrl } from './sourceGuard'

export const AUDIO_CACHE_INDEX_KEY = '@flow_cached_audio_urls_v1'
const MAX_CACHED_TRACKS = 2000
const MAX_URLS_PER_TRACK = 3
const ALL_QUALITIES: readonly LX.Quality[] = [
  'master',
  'atmos_plus',
  'atmos',
  'hires',
  'flac24bit',
  'flac',
  '320k',
  '128k',
]

export interface CachedAudioEntry {
  url: string
  quality: LX.Quality
  requestedQuality?: LX.Quality
  cachedAt: number
}

export type AudioCacheIndexMap = Record<string, CachedAudioEntry[]>

export interface AudioCacheIndexDeps {
  getData: <T>(key: string) => Promise<T | null>
  saveData: (key: string, value: unknown) => Promise<void>
  removeData: (key: string) => Promise<void>
  getStoreMusicUrl: (musicInfo: LX.Music.MusicInfo, quality: LX.Quality) => Promise<string>
  isCached: (url: string) => Promise<boolean>
  now: () => number
}

const defaultDeps: AudioCacheIndexDeps = {
  getData,
  saveData,
  removeData,
  getStoreMusicUrl,
  isCached: isPlayerUrlCached,
  now: () => Date.now(),
}

let memoryIndex: AudioCacheIndexMap | null = null
let loadPromise: Promise<AudioCacheIndexMap> | null = null

const isHttpAudioUrl = (url: unknown): url is string =>
  typeof url === 'string' && /^https?:\/\//i.test(url.trim())

const normalizeIndex = (raw: unknown): AudioCacheIndexMap => {
  if (!raw || typeof raw !== 'object') return {}
  const next: AudioCacheIndexMap = {}
  for (const [musicId, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!musicId || !Array.isArray(entries)) continue
    const clean: CachedAudioEntry[] = []
    const seen = new Set<string>()
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue
      const candidate = item as Partial<CachedAudioEntry>
      if (!isHttpAudioUrl(candidate.url) || seen.has(candidate.url)) continue
      seen.add(candidate.url)
      const quality = ALL_QUALITIES.includes(candidate.quality as LX.Quality)
        ? (candidate.quality as LX.Quality)
        : '128k'
      const requestedQuality = ALL_QUALITIES.includes(candidate.requestedQuality as LX.Quality)
        ? (candidate.requestedQuality as LX.Quality)
        : undefined
      clean.push({
        url: candidate.url,
        quality,
        ...(requestedQuality ? { requestedQuality } : {}),
        cachedAt: Number.isFinite(Number(candidate.cachedAt)) ? Number(candidate.cachedAt) : 0,
      })
      if (clean.length >= MAX_URLS_PER_TRACK) break
    }
    if (clean.length) next[musicId] = clean
  }
  return next
}

const loadIndex = async (deps: AudioCacheIndexDeps = defaultDeps): Promise<AudioCacheIndexMap> => {
  if (memoryIndex) return memoryIndex
  if (loadPromise) return loadPromise
  loadPromise = deps
    .getData<AudioCacheIndexMap>(AUDIO_CACHE_INDEX_KEY)
    .then((raw) => {
      memoryIndex = normalizeIndex(raw)
      return memoryIndex
    })
    .catch(() => {
      memoryIndex = {}
      return memoryIndex
    })
    .finally(() => {
      loadPromise = null
    })
  return loadPromise
}

const pruneIndex = (index: AudioCacheIndexMap): AudioCacheIndexMap => {
  const keys = Object.keys(index)
  if (keys.length <= MAX_CACHED_TRACKS) return index
  const sorted = keys.sort((a, b) => {
    const aTime = index[a]?.[0]?.cachedAt ?? 0
    const bTime = index[b]?.[0]?.cachedAt ?? 0
    return bTime - aTime
  })
  const kept: AudioCacheIndexMap = {}
  for (const key of sorted.slice(0, MAX_CACHED_TRACKS)) {
    kept[key] = index[key]
  }
  return kept
}

/**
 * Record an online audio URL played/fetched for a song so ExoPlayer's SimpleCache entry
 * can always be located again even after quality changes, link-cache cleanup, or track takedowns.
 */
export async function recordAudioCacheUrl(
  musicId: string,
  url: string,
  quality: LX.Quality,
  requestedQuality?: LX.Quality,
  deps: AudioCacheIndexDeps = defaultDeps
): Promise<void> {
  if (!musicId || !isHttpAudioUrl(url)) return
  const index = await loadIndex(deps)
  const existing = index[musicId] ?? []
  const now = deps.now()
  const prevSame = existing.find((item) => item.url === url)
  const filtered = existing.filter((item) => item.url !== url)
  const effectiveQuality =
    prevSame && requestedQuality == null ? prevSame.quality : quality
  const effectiveRequested =
    requestedQuality && requestedQuality !== effectiveQuality
      ? requestedQuality
      : prevSame?.requestedQuality && prevSame.requestedQuality !== effectiveQuality
        ? prevSame.requestedQuality
        : undefined
  const entry: CachedAudioEntry = {
    url,
    quality: effectiveQuality,
    ...(effectiveRequested ? { requestedQuality: effectiveRequested } : {}),
    cachedAt: now,
  }
  index[musicId] = [entry, ...filtered].slice(0, MAX_URLS_PER_TRACK)
  memoryIndex = pruneIndex(index)
  try {
    await deps.saveData(AUDIO_CACHE_INDEX_KEY, memoryIndex)
  } catch {
    // Best-effort persistence; playback must never fail due to index write
  }
}

export async function getRecordedAudioCacheEntries(
  musicId: string,
  deps: AudioCacheIndexDeps = defaultDeps
): Promise<CachedAudioEntry[]> {
  if (!musicId) return []
  const index = await loadIndex(deps)
  return [...(index[musicId] ?? [])]
}

export async function getAudioCacheTrackCount(
  deps: AudioCacheIndexDeps = defaultDeps
): Promise<number> {
  const index = await loadIndex(deps)
  return Object.keys(index).length
}

export async function clearAudioCacheIndex(
  deps: AudioCacheIndexDeps = defaultDeps
): Promise<void> {
  memoryIndex = {}
  loadPromise = null
  try {
    await deps.removeData(AUDIO_CACHE_INDEX_KEY)
  } catch {
    // Ignore storage removal errors
  }
}

export function resetAudioCacheIndexMemoryForTests(): void {
  memoryIndex = null
  loadPromise = null
}

const qualityRankIndex = (quality: LX.Quality): number => {
  const idx = ALL_QUALITIES.indexOf(quality)
  return idx === -1 ? ALL_QUALITIES.length : idx
}

/**
 * Locate a cached audio URL that is confirmed present in ExoPlayer's on-disk SimpleCache.
 * - `prefer`: reuses on-disk cached audio matching either `targetQuality` or the downgraded quality
 *   returned for a previous `targetQuality` request (or any cached Bilibili audio), avoiding
 *   unnecessary signed-URL rotation that breaks cache hits.
 * - `offline_fallback`: scans every recorded URL AND legacy `@music_url__<id>_<quality>` entry
 *   across all qualities when online fetching fails (takedown / copyright loss / offline),
 *   returning the best cached audio URL still stored on disk.
 */
export async function findReusableCachedAudioUrl(
  musicInfo: LX.Music.MusicInfoOnline,
  targetQuality: LX.Quality,
  options: {
    mode: 'prefer' | 'offline_fallback'
    excludeUrl?: string
  },
  deps: AudioCacheIndexDeps = defaultDeps
): Promise<{ url: string; quality: LX.Quality } | null> {
  const recorded = await getRecordedAudioCacheEntries(musicInfo.id, deps)
  const candidates: Array<{ url: string; quality: LX.Quality; priority: number; cachedAt: number }> = []
  const seen = new Set<string>()

  const pushCandidate = (url: string, quality: LX.Quality, priority: number, cachedAt: number) => {
    if (!isHttpAudioUrl(url) || seen.has(url)) return
    if (options.excludeUrl && url === options.excludeUrl) return
    if (isSuspiciousCrossPlatformAudioUrl(musicInfo.source, url)) return
    seen.add(url)
    candidates.push({ url, quality, priority, cachedAt })
  }

  for (const entry of recorded) {
    if (options.mode === 'prefer') {
      const exactMatch = entry.quality === targetQuality
      const downgradedMatch = entry.requestedQuality === targetQuality
      const biliMatch = musicInfo.source === 'bili'
      if (!exactMatch && !downgradedMatch && !biliMatch) continue
      pushCandidate(entry.url, entry.quality, exactMatch ? 0 : 1, entry.cachedAt)
    } else {
      const exactMatch = entry.quality === targetQuality
      pushCandidate(
        entry.url,
        entry.quality,
        exactMatch ? 0 : 10 + qualityRankIndex(entry.quality),
        entry.cachedAt
      )
    }
  }

  // In offline fallback mode, also scan legacy `@music_url__<id>_<quality>` keys so songs
  // cached before this index existed remain playable offline after takedown!
  if (options.mode === 'offline_fallback') {
    const legacyResults = await Promise.all(
      ALL_QUALITIES.map(async (q) => ({
        quality: q,
        url: await deps.getStoreMusicUrl(musicInfo, q).catch(() => ''),
      }))
    )
    for (const item of legacyResults) {
      if (!item.url) continue
      const exactMatch = item.quality === targetQuality
      pushCandidate(
        item.url,
        item.quality,
        exactMatch ? 2 : 20 + qualityRankIndex(item.quality),
        0
      )
    }
  }

  if (!candidates.length) return null

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority
    return b.cachedAt - a.cachedAt
  })

  for (const candidate of candidates) {
    try {
      const cachedOnDisk = await deps.isCached(candidate.url)
      if (cachedOnDisk) {
        return { url: candidate.url, quality: candidate.quality }
      }
    } catch {
      // Ignore individual cache lookup failure and check next candidate
    }
  }

  return null
}
