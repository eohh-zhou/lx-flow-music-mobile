import musicSdk from '@/utils/musicSdk'
import txSdk from '@/utils/musicSdk/tx'
import wyApi from '@/utils/musicSdk/wy'
import wyMusicDetailApi from '@/utils/musicSdk/wy/musicDetail'
import { toNewMusicInfo } from '@/utils'
import settingState from '@/store/setting/state'
import {
  fetchQQDailyRecommend,
  fetchQQGuessYouLike,
  fetchWyPersonalFm,
} from '@/utils/accountPlaylists'
import { hasQQAuthCookie } from '@/utils/qqLogin'
import { hasWyAuthCookie } from '@/utils/wyLogin'
import { generateLxRecommendations } from '@/core/recommendation/service'
import {
  blockRecommendationSignature,
  getBlockedSignatures,
  getRecommendationState,
  hydrateRecommendations,
} from '@/core/recommendation/store'
import { getMusicUrl } from '@/core/music'
import {
  buildRoamSignature,
  interleaveRoamTracks,
  type RoamChannelId,
  type RoamFeedbackState,
  type RoamSourceBucket,
  type RoamTrackItem,
} from './engine'

const CHANNEL_SEARCH_SEEDS: Record<Exclude<RoamChannelId, 'personal' | 'qq_guess' | 'wy_fm'>, string[]> = {
  chinese: ['华语流行 经典', '国风 热门单曲', '华语民谣 宝藏', '粤语经典 金曲', '治愈华语 女声'],
  instrumental: ['钢琴纯音乐 治愈', '轻音乐 睡眠放松', '久石让 坂本龙一 纯音乐', 'lofi chill beats', '吉他指弹 轻音乐'],
  global: ['Billboard Hot Pop', '欧美流行 热单', '日语流行 动漫精选', 'K-Pop 热门', '欧美R&B 氛围'],
}

const WY_FALLBACK_SEEDS = ['热门华语', '网易云热歌', '新歌精选', '口碑金曲', '宝藏单曲']

const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(fallback)
      }
    }, ms)
    promise.then(
      (val) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(val)
        }
      },
      () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(fallback)
        }
      }
    )
  })

const mapOldListToNew = (list: any[] | null | undefined): LX.Music.MusicInfoOnline[] => {
  if (!Array.isArray(list)) return []
  const result: LX.Music.MusicInfoOnline[] = []
  for (const item of list) {
    if (!item) continue
    try {
      const mapped = item.meta ? item : toNewMusicInfo(item)
      if (mapped?.id && mapped?.name) result.push(mapped as LX.Music.MusicInfoOnline)
    } catch {
      // skip malformed entry
    }
  }
  return result
}

const shuffleCopy = <T,>(items: T[]): T[] => {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

const safeSearchTracks = (
  source: 'wy' | 'tx',
  keyword: string,
  page = 1,
  limit = 14
): Promise<LX.Music.MusicInfoOnline[]> => {
  const sdk = (musicSdk as any)[source]
  if (!sdk?.musicSearch?.search) return Promise.resolve([])
  return withTimeout(
    sdk.musicSearch.search(keyword, page, limit).then((res: any) => mapOldListToNew(res?.list)),
    4200,
    []
  )
}

const safeQQBoard = (bangid: string, page = 1): Promise<LX.Music.MusicInfoOnline[]> =>
  withTimeout(
    txSdk.leaderboard.getList(bangid, page).then((res: any) => shuffleCopy(mapOldListToNew(res?.list)).slice(0, 20)),
    4000,
    []
  )

const safeWySimilar = (songId: string): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!songId) return Promise.resolve([])
  return withTimeout(
    (async () => {
      const raw = await wyApi.dailyRec.getSimilarSongs(songId, 10, 0)
      if (!Array.isArray(raw) || !raw.length) return []
      const normalized = raw.map((item: any) => ({
        ...item,
        ar: item.ar ?? item.artists ?? [],
        al: item.al ?? item.album ?? {},
        dt: item.dt ?? item.duration ?? 0,
      }))
      const filtered = await wyMusicDetailApi.filterList({ songs: normalized, privileges: [] })
      return mapOldListToNew(filtered)
    })(),
    4000,
    []
  )
}

export interface FetchRoamBatchOptions {
  channelId: RoamChannelId
  round: number
  seenSignatures: Set<string>
  feedback: RoamFeedbackState
  lastArtist?: string
  recentLikedTrack?: LX.Music.MusicInfoOnline | null
  limit?: number
}

export const fetchRoamBatch = async ({
  channelId,
  round,
  seenSignatures,
  feedback,
  lastArtist = '',
  recentLikedTrack = null,
  limit = 16,
}: FetchRoamBatchOptions): Promise<RoamTrackItem[]> => {
  await hydrateRecommendations()
  const blockedSignatures = getBlockedSignatures()

  const txCookie = (settingState.setting['common.tx_cookie'] || '').trim()
  const wyCookie = (settingState.setting['common.wy_cookie'] || '').trim()
  const txLoggedIn = hasQQAuthCookie(txCookie)
  const wyLoggedIn = hasWyAuthCookie(wyCookie)

  const buckets: RoamSourceBucket[] = []

  // Positive feedback boost: pull related tracks for the most recently liked song/artist
  const boostTask = async (): Promise<RoamSourceBucket | null> => {
    if (!recentLikedTrack) return null
    if (recentLikedTrack.source === 'wy' && wyLoggedIn && recentLikedTrack.meta?.songId) {
      const simi = await safeWySimilar(String(recentLikedTrack.meta.songId))
      if (simi.length) return { tag: '相似心动', tracks: simi, weight: 2 }
    }
    const artist = recentLikedTrack.singer?.split(/[、/,&]+/)[0]?.trim()
    if (artist) {
      const tracks = await safeSearchTracks(recentLikedTrack.source === 'tx' ? 'tx' : 'wy', artist, (round % 2) + 1, 10)
      if (tracks.length) return { tag: '相似心动', tracks: shuffleCopy(tracks), weight: 1 }
    }
    return null
  }

  if (channelId === 'personal') {
    const tasks: Array<Promise<RoamSourceBucket | null>> = [boostTask()]

    // 1) QQ Music stream (Guess You Like + Daily 30 on first round)
    if (txLoggedIn) {
      tasks.push(
        withTimeout(
          fetchQQGuessYouLike(txCookie, 16).then((list) => ({
            tag: 'QQ 猜你喜欢',
            tracks: mapOldListToNew(list),
            weight: 2,
          })),
          4500,
          null
        )
      )
      if (round === 0) {
        tasks.push(
          withTimeout(
            fetchQQDailyRecommend(txCookie).then((res) => ({
              tag: 'QQ 每日推荐',
              tracks: shuffleCopy(mapOldListToNew(res.list)),
              weight: 2,
            })),
            4500,
            null
          )
        )
      }
    }

    // 2) NetEase stream (Personal FM + Daily Recommend on first round)
    if (wyLoggedIn) {
      tasks.push(
        withTimeout(
          fetchWyPersonalFm(wyCookie, 2).then((list) => ({
            tag: '网易云 FM',
            tracks: mapOldListToNew(list),
            weight: 2,
          })),
          4500,
          null
        )
      )
      if (round === 0) {
        tasks.push(
          withTimeout(
            wyApi.dailyRec.getList(wyCookie).then((res: any) => ({
              tag: '网易云日推',
              tracks: shuffleCopy(mapOldListToNew(res?.list)),
              weight: 2,
            })),
            4500,
            null
          )
        )
      }
    }

    // 3) Local Taste Profile Recommendation Engine (instant cached hit on round 0; bounded refresh on later rounds)
    const cachedRec = getRecommendationState().lx
    const cachedMerged = cachedRec ? [...cachedRec.items, ...cachedRec.pool].map((item) => item.musicInfo) : []
    if (round === 0 && cachedMerged.length >= 6) {
      buckets.push({ tag: '个性画像', tracks: shuffleCopy(cachedMerged), weight: 2 })
    } else {
      tasks.push(
        withTimeout(
          generateLxRecommendations({
            sources: ['tx', 'wy'],
            variety: round % 2 === 0 ? 'balanced' : 'explore',
            avoidRecent: true,
            selectedPlaylistIds: [],
            customHint: '',
            targetCount: 14,
          }).then((batch) => {
            const merged = [...batch.items, ...batch.pool].map((item) => item.musicInfo)
            return merged.length ? { tag: '个性画像', tracks: shuffleCopy(merged), weight: 2 } : null
          }),
          4500,
          null
        )
      )
    }

    // 4) Fast multi-platform chart/search fallback so logged-out / new users still load in ~1s
    if (!txLoggedIn || !wyLoggedIn || round > 0) {
      const qqBoardIds = ['4', '26', '27']
      const qqBoardId = qqBoardIds[round % qqBoardIds.length]
      const wySeed = WY_FALLBACK_SEEDS[round % WY_FALLBACK_SEEDS.length]
      tasks.push(
        safeQQBoard(qqBoardId, Math.floor(round / qqBoardIds.length) + 1).then((tracks) =>
          tracks.length ? { tag: 'QQ 精选', tracks, weight: 1 } : null
        )
      )
      tasks.push(
        safeSearchTracks('wy', wySeed, Math.floor(round / WY_FALLBACK_SEEDS.length) + 1, 14).then((tracks) =>
          tracks.length ? { tag: '网易云精选', tracks: shuffleCopy(tracks), weight: 1 } : null
        )
      )
    }

    const settled = await Promise.all(tasks)
    for (const bucket of settled) {
      if (bucket && bucket.tracks.length > 0) buckets.push(bucket)
    }
  } else if (channelId === 'qq_guess') {
    const tasks: Array<Promise<RoamSourceBucket | null>> = [boostTask()]
    if (txLoggedIn) {
      tasks.push(
        withTimeout(
          fetchQQGuessYouLike(txCookie, 18).then((list) => ({
            tag: 'QQ 猜你喜欢',
            tracks: mapOldListToNew(list),
            weight: 3,
          })),
          4500,
          null
        )
      )
      if (round === 0) {
        tasks.push(
          withTimeout(
            fetchQQDailyRecommend(txCookie).then((res) => ({
              tag: 'QQ 每日推荐',
              tracks: shuffleCopy(mapOldListToNew(res.list)),
              weight: 2,
            })),
            4500,
            null
          )
        )
      }
    }
    const qqBoards = ['4', '27', '26']
    tasks.push(
      safeQQBoard(qqBoards[round % qqBoards.length], Math.floor(round / 3) + 1).then((tracks) =>
        tracks.length ? { tag: txLoggedIn ? 'QQ 热门精选' : 'QQ 流行精选', tracks, weight: 1 } : null
      )
    )
    const settled = await Promise.all(tasks)
    for (const b of settled) if (b?.tracks.length) buckets.push(b)
  } else if (channelId === 'wy_fm') {
    const tasks: Array<Promise<RoamSourceBucket | null>> = [boostTask()]
    if (wyLoggedIn) {
      tasks.push(
        withTimeout(
          fetchWyPersonalFm(wyCookie, 3).then((list) => ({
            tag: '网易云 FM',
            tracks: mapOldListToNew(list),
            weight: 3,
          })),
          4500,
          null
        )
      )
      if (round === 0) {
        tasks.push(
          withTimeout(
            wyApi.dailyRec.getList(wyCookie).then((res: any) => ({
              tag: '网易云日推',
              tracks: shuffleCopy(mapOldListToNew(res?.list)),
              weight: 2,
            })),
            4500,
            null
          )
        )
      }
    }
    const wySeed = WY_FALLBACK_SEEDS[round % WY_FALLBACK_SEEDS.length]
    tasks.push(
      safeSearchTracks('wy', wySeed, Math.floor(round / WY_FALLBACK_SEEDS.length) + 1, 16).then((tracks) =>
        tracks.length ? { tag: wyLoggedIn ? '网易云热歌' : '网易云精选', tracks: shuffleCopy(tracks), weight: 1 } : null
      )
    )
    const settled = await Promise.all(tasks)
    for (const b of settled) if (b?.tracks.length) buckets.push(b)
  } else {
    // Scene channels: chinese / instrumental / global
    const seeds = CHANNEL_SEARCH_SEEDS[channelId]
    const kw1 = seeds[round % seeds.length]
    const kw2 = seeds[(round + 1) % seeds.length]
    const page = Math.floor(round / seeds.length) + 1
    const tagMap: Record<typeof channelId, string> = {
      chinese: '华语精选',
      instrumental: '深夜纯音',
      global: '欧美日韩',
    }
    const tag = tagMap[channelId]
    const [txList, wyList, boost] = await Promise.all([
      safeSearchTracks('tx', kw1, page, 14),
      safeSearchTracks('wy', kw2, page, 14),
      boostTask(),
    ])
    if (boost?.tracks.length) buckets.push(boost)
    if (txList.length) buckets.push({ tag, tracks: shuffleCopy(txList), weight: 2 })
    if (wyList.length) buckets.push({ tag, tracks: shuffleCopy(wyList), weight: 2 })
  }

  return interleaveRoamTracks({
    buckets,
    channelId,
    seenSignatures,
    blockedSignatures,
    feedback,
    limit,
    lastArtist,
  })
}

export const dislikeRoamTrack = (musicInfo: LX.Music.MusicInfoOnline) => {
  const sig = buildRoamSignature(musicInfo.name, musicInfo.singer)
  if (sig) blockRecommendationSignature(sig, musicInfo.name, musicInfo.singer)
}

const prefetchedTrackIds = new Set<string>()

/**
 * Quietly warm up the playable URL of the upcoming track so swiping up feels instantaneous.
 * Disable cross-platform fallback retries during background prefetch to keep the JS thread snappy.
 */
export const prefetchRoamTrackUrl = (musicInfo: LX.Music.MusicInfoOnline | undefined) => {
  if (!musicInfo?.id || prefetchedTrackIds.has(musicInfo.id)) return
  prefetchedTrackIds.add(musicInfo.id)
  if (prefetchedTrackIds.size > 120) prefetchedTrackIds.clear()
  void getMusicUrl({ musicInfo, isRefresh: false, allowToggleSource: false }).catch(() => {})
}
