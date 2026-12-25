import { getAllKeys } from '@/plugins/storage'
import { storageDataPrefix } from '@/config/constant'
import { clearLyric, clearMusicUrl, clearOtherSource, getMetaCache } from '@/utils/data'
import { clearAppCache, getAppCacheSize } from '@/utils/nativeModules/cache'
import { clearCache as clearAudioCache, getCacheSize as getAudioCacheSize } from '@/plugins/player/utils'
import { clearAudioCacheIndex, getAudioCacheTrackCount } from '@/core/music/audioCacheIndex'
import { clearRecommendationCache, getRecommendationCacheUsage } from '@/core/recommendation/store'

export interface CacheBreakdown {
  appBytes: number
  audioBytes: number
  audioCacheTrackCount: number
  recommendationBytes: number
  totalBytes: number
  musicUrlCount: number
  lyricCount: number
  otherSourceCount: number
  recommendationCount: number
  lyricKeys: string[]
  otherSourceKeys: string[]
  musicUrlKeys: string[]
}

export interface CacheManagerDeps {
  getAppCacheSize: () => Promise<number>
  getAudioCacheSize: () => Promise<number>
  getAudioCacheTrackCount?: () => Promise<number>
  getAllKeys: () => Promise<readonly string[]>
  getMetaCache: () => Promise<{ otherSourceKeys: string[]; lyricKeys: string[] }>
  getRecommendationCacheUsage: () => Promise<{ bytes: number; count: number }>
  clearAppCache: () => Promise<void>
  clearAudioCache: () => Promise<void>
  clearAudioCacheIndex?: () => Promise<void>
  clearMusicUrl: (keys?: string[]) => Promise<void>
  clearLyric: (keys?: string[]) => Promise<void>
  clearOtherSource: (keys?: string[]) => Promise<void>
  clearRecommendationCache: () => Promise<void>
}

const defaultDeps: CacheManagerDeps = {
  getAppCacheSize,
  getAudioCacheSize,
  getAudioCacheTrackCount,
  getAllKeys,
  getMetaCache,
  getRecommendationCacheUsage,
  clearAppCache,
  clearAudioCache,
  clearAudioCacheIndex,
  clearMusicUrl,
  clearLyric,
  clearOtherSource,
  clearRecommendationCache,
}

export async function inspectCacheBreakdown(deps: CacheManagerDeps = defaultDeps): Promise<CacheBreakdown> {
  const [appBytes, audioBytes, audioCacheTrackCount, allKeys, meta, rec] = await Promise.all([
    deps.getAppCacheSize().catch(() => 0),
    deps.getAudioCacheSize().catch(() => 0),
    (deps.getAudioCacheTrackCount ?? getAudioCacheTrackCount)().catch(() => 0),
    deps.getAllKeys().catch(() => []),
    deps.getMetaCache().catch(() => ({ otherSourceKeys: [], lyricKeys: [] })),
    deps.getRecommendationCacheUsage().catch(() => ({ bytes: 0, count: 0 })),
  ])

  const musicUrlKeys = allKeys.filter((k) => k.startsWith(storageDataPrefix.musicUrl))
  const safeApp = Math.max(0, Number(appBytes) || 0)
  const safeAudio = Math.max(0, Number(audioBytes) || 0)
  const safeRec = Math.max(0, Number(rec.bytes) || 0)

  return {
    appBytes: safeApp,
    audioBytes: safeAudio,
    audioCacheTrackCount: Math.max(0, Number(audioCacheTrackCount) || 0),
    recommendationBytes: safeRec,
    totalBytes: safeApp + safeAudio + safeRec,
    musicUrlCount: musicUrlKeys.length,
    lyricCount: meta.lyricKeys.length,
    otherSourceCount: meta.otherSourceKeys.length,
    recommendationCount: rec.count,
    lyricKeys: meta.lyricKeys,
    otherSourceKeys: meta.otherSourceKeys,
    musicUrlKeys,
  }
}

export type CacheCategory = 'app' | 'audio' | 'musicUrl' | 'lyric' | 'otherSource' | 'recommendation' | 'all'

/**
 * 清理指定类型的可重建缓存。
 * 严禁清理用户歌单、已下载文件、登录 Cookie、听歌统计与 AI 配置。
 */
export async function clearCacheCategory(
  category: CacheCategory,
  snapshot?: CacheBreakdown,
  deps: CacheManagerDeps = defaultDeps
): Promise<void> {
  switch (category) {
    case 'app':
      await deps.clearAppCache()
      return
    case 'audio':
      await Promise.all([
        deps.clearAudioCache(),
        (deps.clearAudioCacheIndex ?? clearAudioCacheIndex)(),
      ])
      return
    case 'musicUrl':
      await deps.clearMusicUrl(snapshot?.musicUrlKeys)
      return
    case 'lyric':
      await deps.clearLyric(snapshot?.lyricKeys)
      return
    case 'otherSource':
      await deps.clearOtherSource(snapshot?.otherSourceKeys)
      return
    case 'recommendation':
      await deps.clearRecommendationCache()
      return
    case 'all':
      await Promise.all([
        deps.clearAppCache(),
        deps.clearAudioCache(),
        (deps.clearAudioCacheIndex ?? clearAudioCacheIndex)(),
        deps.clearMusicUrl(snapshot?.musicUrlKeys),
        deps.clearLyric(snapshot?.lyricKeys),
        deps.clearOtherSource(snapshot?.otherSourceKeys),
        deps.clearRecommendationCache(),
      ])
  }
}
