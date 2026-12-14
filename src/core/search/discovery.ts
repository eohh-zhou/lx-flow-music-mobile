import musicSdk from '@/utils/musicSdk'
import { httpFetch } from '@/utils/request'
import wyMusicDetail from '@/utils/musicSdk/wy/musicDetail'
import { filterData as kgFilterData } from '@/utils/musicSdk/kg/quality_detail'
import {
  getBilibiliData,
  normalizeImage as normalizeBiliImage,
  parseDurationText as parseBiliDuration,
  parseTrackMetadata as parseBiliTrackMetadata,
  stripHtml as stripBiliHtml,
} from '@/utils/musicSdk/bili/utils'
import { formatPlayTime, toNewMusicInfo } from '@/utils'
import { LIST_IDS } from '@/config/constant'
import { getListMusicSync } from '@/utils/listManage'
import listState from '@/store/list/state'

export type DiscoverySource = LX.OnlineSource | 'all'

export interface SearchChartItem {
  id: string
  keyword: string
  subtext?: string
  badge?: '爆' | '热' | '新'
}

export interface SearchDiscoveryChart {
  id: string
  title: string
  items: SearchChartItem[]
  playableTracks?: LX.Music.MusicInfoOnline[]
}

export const MOOD_EXPLORE_ITEMS: SearchChartItem[] = [
  { id: 'mood_1', keyword: '华语经典', subtext: '百听不厌的时代金曲', badge: '热' },
  { id: 'mood_2', keyword: '轻音乐', subtext: '放空与专注伴侣' },
  { id: 'mood_3', keyword: '治愈系', subtext: '温柔松弛的好心情' },
  { id: 'mood_4', keyword: '纯音乐', subtext: '钢琴、吉他与弦乐' },
  { id: 'mood_5', keyword: '粤语金曲', subtext: '港乐怀旧现场' },
  { id: 'mood_6', keyword: '国风古韵', subtext: '戏腔与东方旋律' },
  { id: 'mood_7', keyword: '民谣精选', subtext: '深夜故事与吉他声' },
  { id: 'mood_8', keyword: '睡眠放松', subtext: '舒缓助眠氛围音' },
]

export const DEFAULT_FALLBACK_HOT_WORDS = [
  '周杰伦',
  '林俊杰',
  '陈奕迅',
  '孙燕姿',
  '邓紫棋',
  '薛之谦',
  '陶喆',
  '方大同',
  '王菲',
  '告五人',
  '毛不易',
  '五月天',
]

const SOURCE_HOT_TITLE: Record<string, string> = {
  all: '热搜榜',
  wy: '网易热搜榜',
  tx: 'QQ 热搜榜',
  kw: '酷我热搜榜',
  kg: '酷狗热搜榜',
  mg: '咪咕热搜榜',
  bili: 'B站音乐热榜',
}

const IGNORED_ARTISTS = new Set(['未知', '未知歌手', '群星', 'various artists', 'unknown', 'va'])

const normalizeWord = (raw: string | null | undefined): string => {
  if (!raw || typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim()
}

const wordKey = (word: string): string => word.toLowerCase().replace(/\s+/g, '')

const normalizeSource = (source?: DiscoverySource | string): DiscoverySource => {
  if (!source || source === 'git') return 'all'
  if (
    source === 'all' ||
    source === 'wy' ||
    source === 'tx' ||
    source === 'kw' ||
    source === 'kg' ||
    source === 'mg' ||
    source === 'bili'
  ) {
    return source
  }
  return 'all'
}

const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (!done) {
        done = true
        resolve(fallback)
      }
    }, ms)
    promise.then(
      (value) => {
        if (!done) {
          done = true
          clearTimeout(timer)
          resolve(value)
        }
      },
      () => {
        if (!done) {
          done = true
          clearTimeout(timer)
          resolve(fallback)
        }
      }
    )
  })

/**
 * Extract top artists and representative track titles from local library lists
 * to power personalized "猜你喜欢" search keywords.
 */
export const extractTasteKeywordsFromTracks = (
  tracks: Array<{ name?: string; singer?: string }>,
  limit = 16
): string[] => {
  const artistCounts = new Map<string, { label: string; count: number }>()
  const songCandidates: string[] = []
  const seenSongs = new Set<string>()

  for (const track of tracks) {
    const singerRaw = normalizeWord(track?.singer)
    if (singerRaw) {
      const primary = normalizeWord(singerRaw.split(/[、/,&]+/)[0])
      const key = wordKey(primary)
      if (primary.length >= 2 && primary.length <= 18 && !IGNORED_ARTISTS.has(key)) {
        const cur = artistCounts.get(key)
        if (cur) cur.count += 1
        else artistCounts.set(key, { label: primary, count: 1 })
      }
    }
    const songName = normalizeWord(track?.name?.replace(/\s*[（(][^）)]*[）)]\s*$/g, ''))
    const sKey = wordKey(songName)
    if (songName.length >= 2 && songName.length <= 16 && !seenSongs.has(sKey)) {
      seenSongs.add(sKey)
      songCandidates.push(songName)
    }
  }

  const topArtists = [...artistCounts.values()]
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.label)

  const merged: string[] = []
  const used = new Set<string>()
  const pushUnique = (w: string) => {
    const k = wordKey(w)
    if (!k || used.has(k)) return
    used.add(k)
    merged.push(w)
  }

  for (let i = 0; i < Math.max(topArtists.length, songCandidates.length) && merged.length < limit; i++) {
    if (topArtists[i]) pushUnique(topArtists[i])
    if (i < 4 && songCandidates[i] && merged.length < limit) pushUnique(songCandidates[i])
  }
  return merged.slice(0, limit)
}

export interface GuessYouLikeOptions {
  tasteWords: string[]
  hotWords: string[]
  historyWords: string[]
  page: number
  pageSize?: number
  /** When true (single-platform mode), prioritize that platform's live hot words so switching platforms visibly updates Guess You Like. */
  preferHotFirst?: boolean
}

/**
 * Build a clean 2-column "猜你喜欢" keyword slice (default 6 items) that rotates
 * across refreshes and demotes very recent search history words to stay fresh.
 */
export const buildGuessYouLikePage = ({
  tasteWords,
  hotWords,
  historyWords,
  page,
  pageSize = 6,
  preferHotFirst = false,
}: GuessYouLikeOptions): string[] => {
  const recentHistory = new Set(historyWords.slice(0, 4).map((w) => wordKey(normalizeWord(w))))
  const primaryPool: string[] = []
  const deferredPool: string[] = []
  const seen = new Set<string>()

  const addCandidate = (raw: string) => {
    const clean = normalizeWord(raw)
    const k = wordKey(clean)
    if (!clean || clean.length > 20 || seen.has(k)) return
    seen.add(k)
    if (recentHistory.has(k)) deferredPool.push(clean)
    else primaryPool.push(clean)
  }

  if (preferHotFirst && hotWords.length) {
    // 2 platform hot words -> 1 personal taste word so platform differences are immediately visible
    let h = 0
    let t = 0
    while (h < hotWords.length || t < tasteWords.length) {
      if (h < hotWords.length) addCandidate(hotWords[h++])
      if (h < hotWords.length) addCandidate(hotWords[h++])
      if (t < tasteWords.length) addCandidate(tasteWords[t++])
    }
  } else {
    const maxLen = Math.max(tasteWords.length, hotWords.length)
    for (let i = 0; i < maxLen; i++) {
      if (tasteWords[i]) addCandidate(tasteWords[i])
      if (hotWords[i]) addCandidate(hotWords[i])
    }
  }
  for (const fallback of DEFAULT_FALLBACK_HOT_WORDS) addCandidate(fallback)

  const pool = [...primaryPool, ...deferredPool]
  if (pool.length <= pageSize) return pool

  const start = ((page % Math.ceil(pool.length / pageSize)) * pageSize) % pool.length
  const slice: string[] = []
  for (let i = 0; i < pageSize; i++) {
    slice.push(pool[(start + i) % pool.length])
  }
  return slice
}

/**
 * Merge one or two real-time hot search lists into a ranked chart.
 */
export const buildHotSearchChart = (
  primaryWords: string[],
  secondaryWords: string[] = [],
  limit = 12
): SearchChartItem[] => {
  const merged: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const clean = normalizeWord(raw)
    const k = wordKey(clean)
    if (!clean || seen.has(k)) return
    seen.add(k)
    merged.push(clean)
  }

  const maxLen = Math.max(primaryWords.length, secondaryWords.length)
  for (let i = 0; i < maxLen && merged.length < limit; i++) {
    if (primaryWords[i]) push(primaryWords[i])
    if (secondaryWords[i] && merged.length < limit) push(secondaryWords[i])
  }
  if (merged.length < 6) {
    for (const fallback of DEFAULT_FALLBACK_HOT_WORDS) {
      if (merged.length >= limit) break
      push(fallback)
    }
  }

  return merged.map((keyword, idx) => ({
    id: `hot_${idx}_${keyword}`,
    keyword,
    badge: idx < 2 ? '爆' : idx < 5 ? '热' : undefined,
  }))
}

export const collectLocalTasteKeywords = (limit = 16): string[] => {
  const tracks: Array<{ name?: string; singer?: string }> = []
  const ids = [
    LIST_IDS.LOVE,
    LIST_IDS.DEFAULT,
    ...listState.userList.slice(0, 4).map((l) => l.id),
  ]
  for (const listId of ids) {
    try {
      const list = getListMusicSync(listId)
      if (Array.isArray(list) && list.length) {
        tracks.push(...list.slice(0, 40))
      }
    } catch {
      // ignore empty list
    }
  }
  return extractTasteKeywordsFromTracks(tracks, limit)
}

const mapBoardToTracks = (rawList: any[] | null | undefined, max = 20): LX.Music.MusicInfoOnline[] => {
  if (!Array.isArray(rawList)) return []
  const out: LX.Music.MusicInfoOnline[] = []
  for (const raw of rawList.slice(0, max)) {
    if (!raw) continue
    try {
      const mapped = raw.id && raw.meta ? raw : toNewMusicInfo(raw)
      if (mapped?.id && mapped?.name) out.push(mapped as LX.Music.MusicInfoOnline)
    } catch {
      // skip malformed track
    }
  }
  return out
}

const buildTrackChartItems = (
  prefix: string,
  tracks: LX.Music.MusicInfoOnline[],
  limit = 10
): SearchChartItem[] =>
  tracks.slice(0, limit).map((track, idx) => ({
    id: `${prefix}_${track.id}`,
    keyword: track.name,
    subtext: track.singer || undefined,
    badge: idx === 0 ? '爆' : idx < 3 ? '热' : undefined,
  }))

export interface SearchDiscoverySnapshot {
  source: DiscoverySource
  hotWords: string[]
  charts: SearchDiscoveryChart[]
  fetchedAt: number
}

const CACHE_TTL_MS = 5 * 60 * 1000
const PARTIAL_CACHE_TTL_MS = 15 * 1000
const cachedSnapshots = new Map<DiscoverySource, SearchDiscoverySnapshot>()
const inflightPromises = new Map<DiscoverySource, Promise<SearchDiscoverySnapshot>>()

export const getCachedSearchDiscovery = (
  source: DiscoverySource = 'all'
): SearchDiscoverySnapshot | null => {
  const key = normalizeSource(source)
  const snapshot = cachedSnapshots.get(key)
  if (!snapshot) return null
  const hasPlayableChart = snapshot.charts.some((c) => Boolean(c.playableTracks?.length))
  const ttl = hasPlayableChart ? CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS
  if (Date.now() - snapshot.fetchedAt > ttl) return null
  return snapshot
}

export const buildFallbackDiscoveryCharts = (
  source: DiscoverySource = 'all'
): SearchDiscoveryChart[] => {
  const key = normalizeSource(source)
  return [
    {
      id: `${key}_hot_search`,
      title: SOURCE_HOT_TITLE[key] ?? '热搜榜',
      items: buildHotSearchChart([], [], 10),
    },
    {
      id: 'mood_explore',
      title: '氛围曲风',
      items: MOOD_EXPLORE_ITEMS,
    },
  ]
}

const fetchHotWordsFor = async (source: Exclude<DiscoverySource, 'all' | 'bili'>): Promise<string[]> => {
  const sdk: any = (musicSdk as any)[source]
  if (!sdk?.hotSearch?.getList) return []
  return withTimeout(
    (sdk.hotSearch.getList() as Promise<{ list?: string[] }>)?.then((r) =>
      Array.isArray(r?.list) ? r.list : []
    ) ?? Promise.resolve([]),
    4500,
    [] as string[]
  )
}

const fetchQuickTxBoard = async (
  topid: number,
  limit = 20
): Promise<LX.Music.MusicInfoOnline[]> => {
  const lb: any = (musicSdk as any).tx?.leaderboard
  if (!lb) return []

  if (typeof lb.listDetailRequest === 'function' && typeof lb.filterData === 'function') {
    try {
      const resp = await lb.listDetailRequest(topid, undefined, limit)
      const rawSongs = resp?.body?.toplist?.data?.songInfoList
      if (resp?.body?.code === 0 && Array.isArray(rawSongs) && rawSongs.length) {
        const tracks = mapBoardToTracks(lb.filterData(rawSongs), limit)
        if (tracks.length) return tracks
      }
    } catch {
      // fall through
    }
  }
  if (typeof lb.getList === 'function') {
    try {
      const res = await lb.getList(String(topid), 1)
      return mapBoardToTracks(res?.list, limit)
    } catch {
      return []
    }
  }
  return []
}

const fetchQuickWyBoard = async (
  playlistId: string,
  limit = 20
): Promise<LX.Music.MusicInfoOnline[]> => {
  try {
    const req = httpFetch(`https://music.163.com/api/v6/playlist/detail?id=${playlistId}&n=${limit}`, {
      method: 'get',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://music.163.com/',
      },
    })
    const { statusCode, body } = await req.promise
    const data = body as any
    const rawTracks = data?.playlist?.tracks
    if (statusCode === 200 && data?.code === 200 && Array.isArray(rawTracks) && rawTracks.length) {
      const slice = rawTracks.slice(0, limit)
      if (typeof (wyMusicDetail as any)?.filterList === 'function') {
        const filtered = await (wyMusicDetail as any).filterList({ songs: slice })
        const tracks = mapBoardToTracks(filtered, limit)
        if (tracks.length) return tracks
      }
    }
  } catch {
    // fall through
  }
  const lb: any = (musicSdk as any).wy?.leaderboard
  if (typeof lb?.getList === 'function') {
    try {
      const res = await lb.getList(playlistId, 1)
      return mapBoardToTracks(res?.list, limit)
    } catch {
      return []
    }
  }
  return []
}

const fetchQuickKgBoard = async (
  bangid: string,
  limit = 20
): Promise<LX.Music.MusicInfoOnline[]> => {
  const lb: any = (musicSdk as any).kg?.leaderboard
  if (!lb) return []

  if (typeof lb.getUrl === 'function' && typeof lb.getData === 'function' && typeof kgFilterData === 'function') {
    try {
      const { body } = await lb.getData(lb.getUrl(1, bangid, limit))
      if (body?.errcode === 0 && Array.isArray(body?.data?.info) && body.data.info.length) {
        const listData = await kgFilterData(body.data.info.slice(0, limit), { removeDuplicates: true })
        const tracks = mapBoardToTracks(listData, limit)
        if (tracks.length) return tracks
      }
    } catch {
      // fall through
    }
  }
  if (typeof lb.getList === 'function') {
    try {
      const res = await lb.getList(bangid, 1)
      return mapBoardToTracks(res?.list, limit)
    } catch {
      return []
    }
  }
  return []
}

const fetchSdkBoard = async (
  source: 'kw' | 'mg',
  bangid: string,
  limit = 20
): Promise<LX.Music.MusicInfoOnline[]> => {
  const lb: any = (musicSdk as any)[source]?.leaderboard
  if (typeof lb?.getList !== 'function') return []
  try {
    const res = await lb.getList(bangid, 1)
    return mapBoardToTracks(res?.list, limit)
  } catch {
    return []
  }
}

const mapBiliRankingItem = (item: any): LX.Music.MusicInfoOnline | null => {
  if (!item?.bvid || !/^BV[\da-z]{10}$/i.test(String(item.bvid))) return null
  const rawTitle = stripBiliHtml(item.title ?? '')
  const uploader = stripBiliHtml(item.owner?.name ?? item.author ?? '')
  const parsed = parseBiliTrackMetadata(rawTitle, '', uploader)
  const durationSec = parseBiliDuration(item.duration)
  const img = normalizeBiliImage(item.pic || item.cover || '')
  const types = [{ type: '128k', size: null }]
  const _types = { '128k': { size: null } }
  const songmid = `${item.bvid}_1`
  const oldInfo = {
    name: parsed.name || rawTitle,
    singer: parsed.singer || uploader || 'B站UP主',
    source: 'bili',
    songmid,
    albumName: uploader ? `B站 · ${uploader}` : 'B站音乐',
    interval: formatPlayTime(durationSec),
    img,
    lrc: null,
    types,
    _types,
    typeUrl: {},
  }
  try {
    const mapped = toNewMusicInfo(oldInfo) as LX.Music.MusicInfoOnline
    return mapped?.id && mapped?.name ? mapped : null
  } catch {
    return null
  }
}

const fetchBiliMusicSnapshot = async (): Promise<{
  hotWords: string[]
  charts: SearchDiscoveryChart[]
}> => {
  let rawList: any[] = []
  try {
    const data = await getBilibiliData(
      '/x/web-interface/ranking/v2',
      { rid: 3, type: 'all' },
      { withBuvid: true, timeout: 6000 }
    )
    if (Array.isArray(data?.list)) {
      rawList = data.list
    }
  } catch {
    rawList = []
  }

  // Prefer single songs / performances (<= 12 min) ahead of multi-hour compilations
  const sorted = [...rawList].sort((a, b) => {
    const aShort = (Number(a?.duration) || 0) <= 720 ? 0 : 1
    const bShort = (Number(b?.duration) || 0) <= 720 ? 0 : 1
    return aShort - bShort
  })

  const allTracks: LX.Music.MusicInfoOnline[] = []
  const coverTracks: LX.Music.MusicInfoOnline[] = []
  const originalTracks: LX.Music.MusicInfoOnline[] = []

  for (const item of sorted) {
    const mapped = mapBiliRankingItem(item)
    if (!mapped) continue
    if (allTracks.length < 20) allTracks.push(mapped)
    const tname = String(item?.tname ?? '')
    if (tname.includes('翻唱') && coverTracks.length < 20) {
      coverTracks.push(mapped)
    } else if (
      (tname.includes('演奏') ||
        tname.includes('原创') ||
        tname.includes('MV') ||
        tname.includes('VOCALOID') ||
        tname.includes('现场')) &&
      originalTracks.length < 20
    ) {
      originalTracks.push(mapped)
    }
  }

  const charts: SearchDiscoveryChart[] = []
  if (allTracks.length) {
    charts.push({
      id: 'bili_hot_music',
      title: 'B站音乐热榜',
      items: buildTrackChartItems('bili_hot', allTracks, 10),
      playableTracks: allTracks,
    })
  } else {
    charts.push({
      id: 'bili_hot_search',
      title: 'B站音乐热榜',
      items: buildHotSearchChart([], [], 10),
    })
  }
  if (coverTracks.length >= 3) {
    charts.push({
      id: 'bili_cover_board',
      title: 'B站翻唱榜',
      items: buildTrackChartItems('bili_cover', coverTracks, 10),
      playableTracks: coverTracks,
    })
  }
  if (originalTracks.length >= 3) {
    charts.push({
      id: 'bili_original_board',
      title: '演奏与原创',
      items: buildTrackChartItems('bili_orig', originalTracks, 10),
      playableTracks: originalTracks,
    })
  }
  charts.push({
    id: 'mood_explore',
    title: '氛围曲风',
    items: MOOD_EXPLORE_ITEMS,
  })

  const hotWords = allTracks
    .map((t) => normalizeWord(t.name))
    .filter((w) => w.length >= 2 && w.length <= 18)

  return {
    hotWords: hotWords.length ? hotWords : DEFAULT_FALLBACK_HOT_WORDS,
    charts,
  }
}

const buildChartsForSource = async (
  source: DiscoverySource
): Promise<{ hotWords: string[]; charts: SearchDiscoveryChart[] }> => {
  if (source === 'bili') {
    return withTimeout(fetchBiliMusicSnapshot(), 6500, {
      hotWords: DEFAULT_FALLBACK_HOT_WORDS,
      charts: buildFallbackDiscoveryCharts('bili'),
    })
  }

  if (source === 'wy') {
    const [hot, hotBoard, surgeBoard, guofengBoard] = await Promise.all([
      fetchHotWordsFor('wy'),
      withTimeout(fetchQuickWyBoard('3778678', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickWyBoard('19723756', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickWyBoard('5059642708', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    ])
    const hotItems = buildHotSearchChart(hot, [], 12)
    const charts: SearchDiscoveryChart[] = [{ id: 'wy_hot_search', title: '网易热搜榜', items: hotItems }]
    if (hotBoard.length) {
      charts.push({ id: 'wy_hot_song', title: '网易热歌榜', items: buildTrackChartItems('wy_hot', hotBoard, 10), playableTracks: hotBoard })
    }
    if (surgeBoard.length) {
      charts.push({ id: 'wy_surge', title: '网易飙升榜', items: buildTrackChartItems('wy_surge', surgeBoard, 10), playableTracks: surgeBoard })
    }
    if (guofengBoard.length) {
      charts.push({ id: 'wy_guofeng', title: '网易国风榜', items: buildTrackChartItems('wy_gf', guofengBoard, 10), playableTracks: guofengBoard })
    }
    charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })
    return { hotWords: hotItems.map((i) => i.keyword), charts }
  }

  if (source === 'tx') {
    const [hot, hotBoard, surgeBoard, guofengBoard] = await Promise.all([
      fetchHotWordsFor('tx'),
      withTimeout(fetchQuickTxBoard(26, 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickTxBoard(62, 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickTxBoard(65, 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    ])
    const hotItems = buildHotSearchChart(hot, [], 12)
    const charts: SearchDiscoveryChart[] = [{ id: 'tx_hot_search', title: 'QQ 热搜榜', items: hotItems }]
    if (hotBoard.length) {
      charts.push({ id: 'tx_hot_song', title: 'QQ 热歌榜', items: buildTrackChartItems('tx_hot', hotBoard, 10), playableTracks: hotBoard })
    }
    if (surgeBoard.length) {
      charts.push({ id: 'tx_surge', title: 'QQ 飙升榜', items: buildTrackChartItems('tx_surge', surgeBoard, 10), playableTracks: surgeBoard })
    }
    if (guofengBoard.length) {
      charts.push({ id: 'tx_guofeng', title: 'QQ 国风榜', items: buildTrackChartItems('tx_gf', guofengBoard, 10), playableTracks: guofengBoard })
    }
    charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })
    return { hotWords: hotItems.map((i) => i.keyword), charts }
  }

  if (source === 'kw') {
    const [hot, hotBoard, surgeBoard, gufengBoard] = await Promise.all([
      fetchHotWordsFor('kw'),
      withTimeout(fetchSdkBoard('kw', '16', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchSdkBoard('kw', '93', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchSdkBoard('kw', '278', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    ])
    const hotItems = buildHotSearchChart(hot, [], 12)
    const charts: SearchDiscoveryChart[] = [{ id: 'kw_hot_search', title: '酷我热搜榜', items: hotItems }]
    if (hotBoard.length) {
      charts.push({ id: 'kw_hot_song', title: '酷我热歌榜', items: buildTrackChartItems('kw_hot', hotBoard, 10), playableTracks: hotBoard })
    }
    if (surgeBoard.length) {
      charts.push({ id: 'kw_surge', title: '酷我飙升榜', items: buildTrackChartItems('kw_surge', surgeBoard, 10), playableTracks: surgeBoard })
    }
    if (gufengBoard.length) {
      charts.push({ id: 'kw_gufeng', title: '酷我古风榜', items: buildTrackChartItems('kw_gf', gufengBoard, 10), playableTracks: gufengBoard })
    }
    charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })
    return { hotWords: hotItems.map((i) => i.keyword), charts }
  }

  if (source === 'kg') {
    const [hot, top500, surgeBoard, gufengBoard] = await Promise.all([
      fetchHotWordsFor('kg'),
      withTimeout(fetchQuickKgBoard('8888', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickKgBoard('6666', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchQuickKgBoard('33161', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    ])
    const hotItems = buildHotSearchChart(hot, [], 12)
    const charts: SearchDiscoveryChart[] = [{ id: 'kg_hot_search', title: '酷狗热搜榜', items: hotItems }]
    if (top500.length) {
      charts.push({ id: 'kg_top500', title: '酷狗 TOP500', items: buildTrackChartItems('kg_top', top500, 10), playableTracks: top500 })
    }
    if (surgeBoard.length) {
      charts.push({ id: 'kg_surge', title: '酷狗飙升榜', items: buildTrackChartItems('kg_surge', surgeBoard, 10), playableTracks: surgeBoard })
    }
    if (gufengBoard.length) {
      charts.push({ id: 'kg_gufeng', title: '酷狗古风榜', items: buildTrackChartItems('kg_gf', gufengBoard, 10), playableTracks: gufengBoard })
    }
    charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })
    return { hotWords: hotItems.map((i) => i.keyword), charts }
  }

  if (source === 'mg') {
    const [hot, hotBoard, newBoard, guofengBoard] = await Promise.all([
      fetchHotWordsFor('mg'),
      withTimeout(fetchSdkBoard('mg', '27186466', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchSdkBoard('mg', '27553319', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
      withTimeout(fetchSdkBoard('mg', '83176390', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    ])
    const hotItems = buildHotSearchChart(hot, [], 12)
    const charts: SearchDiscoveryChart[] = [{ id: 'mg_hot_search', title: '咪咕热搜榜', items: hotItems }]
    if (hotBoard.length) {
      charts.push({ id: 'mg_hot_song', title: '咪咕热歌榜', items: buildTrackChartItems('mg_hot', hotBoard, 10), playableTracks: hotBoard })
    }
    if (newBoard.length) {
      charts.push({ id: 'mg_new_song', title: '咪咕新歌榜', items: buildTrackChartItems('mg_new', newBoard, 10), playableTracks: newBoard })
    }
    if (guofengBoard.length) {
      charts.push({ id: 'mg_guofeng', title: '咪咕国风榜', items: buildTrackChartItems('mg_gf', guofengBoard, 10), playableTracks: guofengBoard })
    }
    charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })
    return { hotWords: hotItems.map((i) => i.keyword), charts }
  }

  // Default: 'all' (Aggregated multi-platform blend: NetEase + QQ Music)
  const [wyHot, txHot, hotBoard, surgeBoard, guofengBoard] = await Promise.all([
    fetchHotWordsFor('wy'),
    fetchHotWordsFor('tx'),
    withTimeout(fetchQuickTxBoard(26, 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    withTimeout(fetchQuickWyBoard('19723756', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
    withTimeout(fetchQuickWyBoard('5059642708', 20), 6500, [] as LX.Music.MusicInfoOnline[]),
  ])

  const hotItems = buildHotSearchChart(wyHot, txHot, 12)
  const charts: SearchDiscoveryChart[] = [{ id: 'all_hot_search', title: '热搜榜', items: hotItems }]
  if (hotBoard.length) {
    charts.push({ id: 'all_hot_song', title: '热歌榜', items: buildTrackChartItems('all_hot', hotBoard, 10), playableTracks: hotBoard })
  }
  if (surgeBoard.length) {
    charts.push({ id: 'all_surge', title: '飙升榜', items: buildTrackChartItems('all_surge', surgeBoard, 10), playableTracks: surgeBoard })
  }
  if (guofengBoard.length) {
    charts.push({ id: 'all_guofeng', title: '国风榜', items: buildTrackChartItems('all_gf', guofengBoard, 10), playableTracks: guofengBoard })
  }
  charts.push({ id: 'mood_explore', title: '氛围曲风', items: MOOD_EXPLORE_ITEMS })

  return { hotWords: hotItems.map((i) => i.keyword), charts }
}

export const fetchSearchDiscoveryCharts = async (
  source: DiscoverySource = 'all',
  force = false
): Promise<SearchDiscoverySnapshot> => {
  const key = normalizeSource(source)
  if (!force) {
    const cached = getCachedSearchDiscovery(key)
    if (cached) return cached
    const inflight = inflightPromises.get(key)
    if (inflight) return inflight
  }

  const task = (async () => {
    const { hotWords, charts } = await buildChartsForSource(key)
    const snapshot: SearchDiscoverySnapshot = {
      source: key,
      hotWords,
      charts,
      fetchedAt: Date.now(),
    }
    cachedSnapshots.set(key, snapshot)
    return snapshot
  })()

  inflightPromises.set(key, task)
  try {
    return await task
  } finally {
    if (inflightPromises.get(key) === task) inflightPromises.delete(key)
  }
}
