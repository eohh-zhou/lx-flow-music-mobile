import { httpFetch } from './request'
import { formatPlayCount } from './index'
import { parseCookieString, normalizeQQUin } from './qqLogin'
import wyUserApi from './musicSdk/wy/user'
import { weapi } from './musicSdk/wy/utils/crypto'
import wyMusicDetailApi from './musicSdk/wy/musicDetail'

export type AccountPlaylistSource = 'tx' | 'wy'

export interface AccountPlaylistItem {
  id: string
  rawId: string
  dirId?: string
  tid?: string
  source: AccountPlaylistSource
  name: string
  author: string
  img: string
  desc: string
  playCount: number
  trackCount: number
  subscribed: boolean
  userId?: number | string
}

export interface SplitAccountPlaylists {
  created: AccountPlaylistItem[]
  collected: AccountPlaylistItem[]
}

const MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const QQ_USER_CREATED_URL = 'https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss'
const QQ_USER_COLLECTED_URL = 'https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg'
const QQ_PLAYLIST_DETAIL_URL = 'https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg'
const QQ_LIKED_FALLBACK_COVER = 'https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg'

const PLACEHOLDER_COVER_PATTERNS = [
  /cover_love_300\.jpg/i,
  /default_cover/i,
  /default_pic/i,
  /300_albumpic_0/i,
  /T002R\d+x\d+M000\.jpg/i,
  /\/0\.jpg$/i,
  /no_cover/i,
  /music\.126\.net\/.*\/(?:109951162868128395|109951162868126486)\.jpg/i,
]

const playlistListCache = new Map<string, AccountPlaylistItem[]>()
const firstTrackCoverCache = new Map<string, string>()

export const normalizeCoverUrl = (url: unknown): string => {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
  if (trimmed.startsWith('file://') || trimmed.startsWith('content://')) return trimmed
  const normalized = trimmed.replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://')
  return /^https:\/\/[^\s]+$/i.test(normalized) ? normalized : ''
}

export const isPlaceholderPlaylistCover = (url: unknown): boolean => {
  const normalized = normalizeCoverUrl(url)
  if (!normalized) return true
  return PLACEHOLDER_COVER_PATTERNS.some((pattern) => pattern.test(normalized))
}

/**
 * Pick the first track's album cover image from a playlist's songs.
 * Checks track 0 first, and if missing falls back to the first few tracks with a valid cover.
 */
export const pickFirstTrackCover = (tracks: Array<Record<string, any>> | null | undefined): string => {
  if (!Array.isArray(tracks) || tracks.length === 0) return ''
  const limit = Math.min(tracks.length, 8)
  for (let i = 0; i < limit; i++) {
    const item = tracks[i]
    if (!item || typeof item !== 'object') continue
    const candidate =
      item.meta?.picUrl ??
      item.picUrl ??
      item.img ??
      item.al?.picUrl ??
      item.album?.picUrl ??
      ''
    const cover = normalizeCoverUrl(candidate)
    if (cover) return cover
  }
  return ''
}

const isLikedPlaylistName = (name: string): boolean => /我喜欢|我的喜欢|喜欢的音乐/i.test(name)

export const splitAccountPlaylists = (list: AccountPlaylistItem[]): SplitAccountPlaylists => {
  const created: AccountPlaylistItem[] = []
  const collected: AccountPlaylistItem[] = []
  for (const item of list) {
    if (item.subscribed) collected.push(item)
    else created.push(item)
  }
  created.sort((a, b) => Number(isLikedPlaylistName(b.name)) - Number(isLikedPlaylistName(a.name)))
  return { created, collected }
}

const getGtk = (skey: string): number => {
  let hash = 5381
  for (let i = 0; i < skey.length; i++) {
    hash += (hash << 5) + skey.charCodeAt(i)
  }
  return hash & 0x7fffffff
}

const getQQUinFromCookie = (cookie: string): string => {
  const cookies = parseCookieString(cookie)
  for (const name of ['uin', 'p_uin', 'wxuin', 'qqmusic_uin', 'p_luin', 'lwxuin']) {
    const uin = normalizeQQUin(cookies.get(name))
    if (uin !== '0') return uin
  }
  return '0'
}

const buildQQComm = (cookie: string) => {
  const cookies = parseCookieString(cookie)
  const skey = cookies.get('p_skey') ?? cookies.get('skey') ?? ''
  const authst = cookies.get('qqmusic_key') ?? cookies.get('qm_keyst') ?? ''
  const loginType = cookies.get('tmeLoginType')
  const comm: Record<string, any> = {
    ct: 24,
    cv: 0,
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    notice: 0,
    platform: 'yqq.json',
    needNewCode: 1,
    uin: getQQUinFromCookie(cookie),
  }
  if (skey) comm.g_tk_new_20200303 = getGtk(skey)
  if (authst) comm.authst = authst
  if (loginType && /^\d+$/.test(loginType)) comm.tmeLoginType = Number(loginType)
  return comm
}

const parseQQBody = (body: unknown): Record<string, any> => {
  if (body && typeof body === 'object') return body as Record<string, any>
  const text = String(body ?? '')
    .trim()
    .replace(/^[^(]+\(([\s\S]*)\)\s*$/, '$1')
  try {
    return JSON.parse(text) as Record<string, any>
  } catch {
    throw new Error('QQ 音乐返回了无法解析的数据')
  }
}

const formatDuration = (seconds: unknown): string | null => {
  const value = Number(seconds ?? 0)
  if (!Number.isFinite(value) || value <= 0) return null
  const min = Math.floor(value / 60)
  const sec = Math.floor(value % 60)
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

const formatFileSize = (size: unknown): string | null => {
  const value = Number(size ?? 0)
  if (!value) return null
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)}M`
  return `${(value / 1024).toFixed(2)}K`
}

const buildQQQualities = (file: Record<string, any> = {}) => {
  const fields: Array<[string, string]> = [
    ['128k', 'size_128mp3'],
    ['320k', 'size_320mp3'],
    ['flac', 'size_flac'],
    ['flac24bit', 'size_hires'],
  ]
  const types: Array<{ type: string; size: string | null }> = []
  const _types: Record<string, { size: string | null }> = {}
  for (const [type, field] of fields) {
    if (!Number(file[field])) continue
    const size = formatFileSize(file[field])
    types.push({ type, size })
    _types[type] = { size }
  }
  if (!types.length) {
    types.push({ type: '128k', size: null })
    _types['128k'] = { size: null }
  }
  return { types, _types }
}

const toQQAlbumCover = (albumMid: string, size: 300 | 500 = 500): string =>
  albumMid ? `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${albumMid}.jpg` : ''

export const mapQQRawSongToOldInfo = (rawSong: Record<string, any>) => {
  const song = rawSong?.songInfo ?? rawSong?.songinfo ?? rawSong ?? {}
  const album = song.album && typeof song.album === 'object' ? song.album : {}
  const singer = Array.isArray(song.singer)
    ? song.singer
        .map((s: any) => s?.name)
        .filter(Boolean)
        .join('、')
    : String(song.singername ?? '')
  const { types, _types } = buildQQQualities(song.file)
  const albumMid = String(album.mid ?? song.albummid ?? '')
  const albumId = String(album.id ?? song.albumid ?? albumMid)
  const songmid = String(song.mid ?? song.songmid ?? '')
  return {
    singer,
    name: String(song.title ?? song.songname ?? song.name ?? ''),
    albumName: String(album.name ?? song.albumname ?? ''),
    albumId,
    source: 'tx',
    interval: formatDuration(song.interval ?? song.duration),
    songId: song.id ?? song.songid ?? '',
    albumMid,
    strMediaMid: String(song.file?.media_mid ?? song.strMediaMid ?? songmid),
    songmid,
    img: toQQAlbumCover(albumMid, 500),
    types,
    _types,
    typeUrl: {},
  }
}

const buildQueryUrl = (base: string, query: Record<string, string | number>) => {
  const parts = Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  return `${base}?${parts.join('&')}`
}

const requestQQMusicu = async (reqBody: Record<string, any>, cookie: string) => {
  const req = httpFetch(MUSICU_URL, {
    method: 'post',
    credentials: 'omit',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      Cookie: cookie,
    },
    body: {
      comm: buildQQComm(cookie),
      req_0: reqBody,
    },
  })
  const { statusCode, body } = await req.promise
  if (statusCode !== 200) throw new Error(`QQ 音乐请求失败（HTTP ${statusCode}）`)
  const parsed = parseQQBody(body)
  if (Number(parsed.code ?? 0) !== 0) throw new Error(`QQ 音乐接口返回异常（code ${parsed.code}）`)
  const item = parsed.req_0
  if (!item || Number(item.code ?? -1) !== 0) {
    if (Number(item?.code) === 1000) {
      throw new Error('QQ 音乐登录态已失效，请在设置中重新登录')
    }
    throw new Error(`QQ 音乐模块返回异常（code ${item?.code ?? -1}）`)
  }
  return item.data ?? {}
}

const applyCachedFirstCovers = (items: AccountPlaylistItem[]): AccountPlaylistItem[] =>
  items.map((item) => {
    const cacheKey = item.source === 'tx' ? `tx:${item.dirId ?? ''}_${item.tid ?? ''}` : `wy:${item.rawId}`
    const cachedCover = firstTrackCoverCache.get(cacheKey)
    return cachedCover && cachedCover !== item.img ? { ...item, img: cachedCover } : item
  })

export const getCachedAccountPlaylists = (source: AccountPlaylistSource, cookie: string): AccountPlaylistItem[] | null => {
  const key = `${source}:${cookie.slice(0, 48)}:${cookie.length}`
  const cached = playlistListCache.get(key)
  return cached ? applyCachedFirstCovers(cached) : null
}

const setCachedAccountPlaylists = (source: AccountPlaylistSource, cookie: string, items: AccountPlaylistItem[]) => {
  const key = `${source}:${cookie.slice(0, 48)}:${cookie.length}`
  playlistListCache.set(key, items)
}

export const clearAccountPlaylistsCache = (source?: AccountPlaylistSource) => {
  if (!source) {
    playlistListCache.clear()
    firstTrackCoverCache.clear()
    return
  }
  for (const key of Array.from(playlistListCache.keys())) {
    if (key.startsWith(`${source}:`)) playlistListCache.delete(key)
  }
  for (const key of Array.from(firstTrackCoverCache.keys())) {
    if (key.startsWith(`${source}:`)) firstTrackCoverCache.delete(key)
  }
}

/**
 * Fetch user's created (including "我喜欢") and collected playlists from QQ Music,
 * matching desktop's getQQMusicAccountPlaylists protocol.
 */
export const fetchQQAccountPlaylists = async (
  cookie: string,
  forceRefresh = false
): Promise<AccountPlaylistItem[]> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) throw new Error('请先登录 QQ 音乐账号')

  if (!forceRefresh) {
    const cached = getCachedAccountPlaylists('tx', trimmed)
    if (cached) return cached
  }

  const uin = getQQUinFromCookie(trimmed)
  if (uin === '0') throw new Error('QQ 音乐 Cookie 缺少账号标识，请重新登录')

  const headers = {
    Origin: 'https://y.qq.com',
    Referer: 'https://y.qq.com/portal/profile.html',
    Cookie: trimmed,
  }

  const createdUrl = buildQueryUrl(QQ_USER_CREATED_URL, {
    hostUin: 0,
    hostuin: uin,
    sin: 0,
    size: 200,
    g_tk: 5381,
    loginUin: uin,
    format: 'json',
    inCharset: 'utf8',
    outCharset: 'utf-8',
    notice: 0,
    platform: 'yqq.json',
    needNewCode: 0,
  })

  const collectedUrl = buildQueryUrl(QQ_USER_COLLECTED_URL, {
    ct: 20,
    cid: 205360956,
    userid: uin,
    reqtype: 3,
    sin: 0,
    ein: 199,
    format: 'json',
  })

  const [createdRes, collectedRes] = await Promise.allSettled([
    httpFetch(createdUrl, { method: 'get', credentials: 'omit', headers }).promise,
    httpFetch(collectedUrl, { method: 'get', credentials: 'omit', headers }).promise,
  ])

  if (createdRes.status === 'rejected' && collectedRes.status === 'rejected') {
    throw createdRes.reason instanceof Error ? createdRes.reason : new Error(String(createdRes.reason))
  }

  const extractList = (res: PromiseSettledResult<any>, field: 'disslist' | 'cdlist'): Array<Record<string, any>> => {
    if (res.status === 'rejected' || res.value?.statusCode !== 200) return []
    try {
      const body = parseQQBody(res.value.body)
      if (Number(body.code ?? 0) === 4000) return []
      const arr = body.data?.[field] ?? body[field] ?? []
      return Array.isArray(arr) ? arr : []
    } catch {
      return []
    }
  }

  const mapItem = (item: Record<string, any>, subscribed: boolean): AccountPlaylistItem => {
    const creator = item.creator && typeof item.creator === 'object' ? item.creator : {}
    const dirId = String(item.dirid ?? item.dissid ?? item.id ?? '')
    const tid = String(item.tid ?? item.dissid ?? item.id ?? '')
    const cacheKey = `tx:${dirId}_${tid}`
    const cachedFirstCover = firstTrackCoverCache.get(cacheKey) || ''
    const rawCover =
      normalizeCoverUrl(item.diss_cover) ||
      normalizeCoverUrl(item.logo) ||
      normalizeCoverUrl(item.picurl) ||
      normalizeCoverUrl(item.cover) ||
      (!subscribed && dirId === '201' ? QQ_LIKED_FALLBACK_COVER : '')

    return {
      id: `qqaccount_${dirId}_${tid}`,
      rawId: tid && tid !== '0' ? tid : dirId,
      dirId,
      tid,
      source: 'tx',
      name: String(item.diss_name ?? item.dissname ?? item.name ?? item.title ?? '').trim(),
      author: String(item.hostname ?? item.nick ?? creator.nick ?? creator.name ?? 'QQ 音乐').trim(),
      img: cachedFirstCover || rawCover,
      desc: String(item.desc ?? item.description ?? item.introduction ?? '').trim(),
      playCount: Number(item.listen_num ?? item.visitnum ?? item.play_count ?? 0),
      trackCount: Number(item.song_cnt ?? item.songnum ?? item.total_song_num ?? item.song_count ?? 0),
      subscribed,
    }
  }

  const created = extractList(createdRes, 'disslist').map((item) => mapItem(item, false))
  const collected = extractList(collectedRes, 'cdlist').map((item) => mapItem(item, true))

  const seen = new Set<string>()
  const list = created
    .concat(collected)
    .filter((item) => {
      const key = item.tid && item.tid !== '0' ? item.tid : `dir:${item.dirId}`
      const label = `${item.name} ${item.author}`.toLowerCase()
      if ((!/^\d+$/.test(item.dirId || '') && !/^\d+$/.test(item.tid || '')) || !item.name || seen.has(key)) {
        return false
      }
      if (/qzone|空间|背景音乐/i.test(label)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => Number(isLikedPlaylistName(b.name)) - Number(isLikedPlaylistName(a.name)))

  setCachedAccountPlaylists('tx', trimmed, list)
  return list
}

/**
 * Fetch personalized QQ Music daily recommendations (今日私享 · 每日 30 首, dirid: 202),
 * matching desktop's getDailyRecommend protocol.
 */
export const fetchQQDailyRecommend = async (
  cookie: string
): Promise<{
  info: { name: string; desc: string; img: string }
  list: ReturnType<typeof mapQQRawSongToOldInfo>[]
  total: number
}> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) throw new Error('请先登录 QQ 音乐账号')
  const uin = getQQUinFromCookie(trimmed)
  const euin = parseCookieString(trimmed).get('euin') || ''
  const hostUin = uin !== '0' ? uin : euin
  if (!hostUin) throw new Error('QQ 音乐 Cookie 缺少账号标识，请重新登录')

  const data = await requestQQMusicu(
    {
      module: 'music.srfDissInfo.DissInfo',
      method: 'CgiGetDiss',
      param: {
        dirid: 202,
        uinAttached: true,
        enc_host_uin: hostUin,
        local_time: Math.floor(Date.now() / 1000),
      },
    },
    trimmed
  )
  const rawSongs: Array<Record<string, any>> = Array.isArray(data.songlist) ? data.songlist : []
  const songs = rawSongs.map(mapQQRawSongToOldInfo).filter((s) => Boolean(s.songmid))
  const dirinfo = data.dirinfo ?? {}
  return {
    info: {
      name: String(dirinfo.dissname ?? dirinfo.title ?? '今日私享'),
      desc: 'QQ 音乐每日推荐',
      img: normalizeCoverUrl(dirinfo.picurl ?? dirinfo.logo) || pickFirstTrackCover(songs),
    },
    list: songs,
    total: Number(data.total_song_num ?? songs.length),
  }
}

/**
 * Fetch personalized QQ Music "猜你喜欢" dynamic radio stream (radioId=99),
 * matching desktop's getRadarTracks(99) protocol.
 */
export const fetchQQGuessYouLike = async (
  cookie: string,
  targetCount = 15
): Promise<ReturnType<typeof mapQQRawSongToOldInfo>[]> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) return []
  const uin = getQQUinFromCookie(trimmed)
  const euin = parseCookieString(trimmed).get('euin') || ''
  if (uin === '0' && !euin) return []

  const songMap = new Map<string, ReturnType<typeof mapQQRawSongToOldInfo>>()
  for (let batch = 0; batch < 3 && songMap.size < targetCount; batch++) {
    try {
      const data = await requestQQMusicu(
        {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: {},
        },
        trimmed
      )
      const rawTracks =
        [data.tracks, data.track, data.songList, data.vec_song].find((v) => Array.isArray(v)) ?? []
      const mapped = rawTracks
        .map((item: any) => mapQQRawSongToOldInfo(item?.Track ?? item))
        .filter((item: ReturnType<typeof mapQQRawSongToOldInfo>) => Boolean(item.songmid))
      if (!mapped.length) break
      for (const song of mapped) {
        if (!songMap.has(song.songmid)) songMap.set(song.songmid, song)
      }
    } catch {
      break
    }
  }
  return Array.from(songMap.values()).slice(0, targetCount)
}

/**
 * Fetch NetEase Cloud Music Personal FM stream via weapi/v1/radio/get.
 */
export const fetchWyPersonalFm = async (
  cookie: string,
  rounds = 2
): Promise<Array<Record<string, any>>> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) return []
  const csrfToken = (trimmed.match(/_csrf=([^;\s]+)/) || [])[1] || ''
  const rawSongs: any[] = []
  const seenIds = new Set<string>()

  for (let i = 0; i < rounds; i++) {
    try {
      const req = httpFetch(`https://music.163.com/weapi/v1/radio/get?csrf_token=${csrfToken}`, {
        method: 'post',
        credentials: 'omit',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Origin: 'https://music.163.com',
          Referer: 'https://music.163.com/',
          cookie: trimmed,
        },
        form: weapi({ csrf_token: csrfToken }),
      })
      const { statusCode, body } = await req.promise
      const parsed = typeof body === 'string' ? JSON.parse(body) : body
      if (statusCode !== 200 || Number(parsed?.code) !== 200 || !Array.isArray(parsed?.data)) break
      for (const item of parsed.data) {
        const id = String(item?.id ?? '')
        if (!id || seenIds.has(id)) continue
        seenIds.add(id)
        // Normalize personal_fm shape (artists/album) to musicDetail filterList shape (ar/al)
        rawSongs.push({
          ...item,
          ar: item.ar ?? item.artists ?? [],
          al: item.al ?? item.album ?? {},
          dt: item.dt ?? item.duration ?? 0,
        })
      }
    } catch {
      break
    }
  }

  if (!rawSongs.length) return []
  try {
    const filtered = await wyMusicDetailApi.filterList({ songs: rawSongs, privileges: [] })
    return Array.isArray(filtered) ? filtered : []
  } catch {
    return []
  }
}

/**
 * Lightweight lookup for a QQ playlist's first track album cover (fetches only top 3 tracks).
 */
export const fetchQQPlaylistFirstTrackCover = async (
  { dirId = '', tid = '' }: { dirId?: string; tid?: string },
  cookie: string
): Promise<string> => {
  const cacheKey = `tx:${dirId}_${tid}`
  if (firstTrackCoverCache.has(cacheKey)) {
    return firstTrackCoverCache.get(cacheKey) || ''
  }
  const trimmed = (cookie || '').trim()
  if (!trimmed) return ''
  const uin = getQQUinFromCookie(trimmed)
  if (uin === '0') return ''

  const addresses = [
    ...(tid && tid !== '0' && /^\d+$/.test(tid) ? [{ disstid: Number(tid), dirid: 0 }] : []),
    ...(dirId && dirId !== '0' && /^\d+$/.test(dirId) ? [{ disstid: 0, dirid: Number(dirId) }] : []),
  ]

  for (const address of addresses) {
    try {
      const data = await requestQQMusicu(
        {
          module: 'music.srfDissInfo.DissInfo',
          method: 'CgiGetDiss',
          param: {
            new_format: 1,
            ...address,
            uinAttached: true,
            enc_host_uin: uin,
            song_begin: 0,
            song_num: 5,
            onlysonglist: 1,
            need_game_ad: 0,
            optype: 2,
            orderlist: 0,
            tag: 0,
            userinfo: 0,
            is_mobile: 1,
            local_time: Math.floor(Date.now() / 1000),
          },
        },
        trimmed
      )
      const songs = Array.isArray(data.songlist) ? data.songlist.map(mapQQRawSongToOldInfo) : []
      const cover = pickFirstTrackCover(songs)
      if (cover) {
        firstTrackCoverCache.set(cacheKey, cover)
        return cover
      }
    } catch {
      // Try next address
    }
  }
  return ''
}

/**
 * Fetch full track list for a QQ Music account playlist (`qqaccount_${dirId}_${tid}`),
 * matching desktop's getQQMusicAccountPlaylistDetail.
 */
export const fetchQQAccountPlaylistDetail = async (
  rawAccountId: string,
  cookie: string
): Promise<{
  list: ReturnType<typeof mapQQRawSongToOldInfo>[]
  page: number
  limit: number
  total: number
  source: 'tx'
  info: { name: string; img: string; desc: string; author: string; play_count: string }
}> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) throw new Error('请先登录 QQ 音乐账号')
  const uin = getQQUinFromCookie(trimmed)
  const [rawDirId = '', rawTid = ''] = String(rawAccountId).split('_')
  const dirId = /^\d+$/.test(rawDirId) ? rawDirId : ''
  const tid = /^\d+$/.test(rawTid) ? rawTid : ''
  if (!dirId && !tid) throw new Error('QQ 音乐歌单 ID 无效')

  const addresses = [
    ...(tid && tid !== '0' ? [{ disstid: Number(tid), dirid: 0 }] : []),
    ...(dirId && dirId !== '0' ? [{ disstid: 0, dirid: Number(dirId) }] : []),
  ]

  let bestData: Record<string, any> | null = null
  let bestSongs: ReturnType<typeof mapQQRawSongToOldInfo>[] = []
  let lastError: unknown = null

  for (const address of addresses) {
    try {
      const data = await requestQQMusicu(
        {
          module: 'music.srfDissInfo.DissInfo',
          method: 'CgiGetDiss',
          param: {
            new_format: 1,
            ...address,
            uinAttached: true,
            enc_host_uin: uin,
            song_begin: 0,
            song_num: 1000,
            onlysonglist: 0,
            need_game_ad: 0,
            optype: 2,
            orderlist: 0,
            tag: 1,
            userinfo: 1,
            is_mobile: 1,
            local_time: Math.floor(Date.now() / 1000),
          },
        },
        trimmed
      )
      const rawSongs: Array<Record<string, any>> = Array.isArray(data.songlist) ? data.songlist : []
      const songs = rawSongs.map(mapQQRawSongToOldInfo).filter((s) => Boolean(s.songmid))
      if (!bestData || songs.length > bestSongs.length) {
        bestData = data
        bestSongs = songs
      }
      if (songs.length) break
    } catch (err) {
      lastError = err
    }
  }

  if (bestData) {
    const info = bestData.dirinfo ?? bestData.dissinfo ?? {}
    const firstCover = pickFirstTrackCover(bestSongs)
    if (firstCover) firstTrackCoverCache.set(`tx:${dirId}_${tid}`, firstCover)
    const rawImg =
      normalizeCoverUrl(info.picurl) || normalizeCoverUrl(info.logo) || normalizeCoverUrl(info.diss_cover)
    const img = firstCover || rawImg || (dirId === '201' ? QQ_LIKED_FALLBACK_COVER : '')
    return {
      list: bestSongs,
      page: 1,
      limit: Math.max(bestSongs.length, 1),
      total: Number(bestData.total_song_num ?? bestSongs.length),
      source: 'tx',
      info: {
        name: String(info.dissname ?? info.title ?? info.name ?? 'QQ 音乐歌单'),
        desc: String(info.desc ?? info.description ?? ''),
        img,
        author: String(info.nickname ?? info.nick ?? info.hostname ?? 'QQ 音乐'),
        play_count: info.visitnum || info.listen_num ? formatPlayCount(info.visitnum ?? info.listen_num) : '',
      },
    }
  }

  const playlistId = tid && tid !== '0' ? tid : dirId
  const detailUrl = buildQueryUrl(QQ_PLAYLIST_DETAIL_URL, {
    type: 1,
    json: 1,
    utf8: 1,
    onlysong: 0,
    new_format: 1,
    disstid: playlistId,
    loginUin: uin,
    format: 'json',
  })

  try {
    const { statusCode, body } = await httpFetch(detailUrl, {
      method: 'get',
      credentials: 'omit',
      headers: {
        Origin: 'https://y.qq.com',
        Referer: 'https://y.qq.com/n/yqq/playlist',
        Cookie: trimmed,
      },
    }).promise
    if (statusCode !== 200) throw new Error(`读取 QQ 音乐歌单失败（HTTP ${statusCode}）`)
    const parsed = parseQQBody(body)
    if (Number(parsed.code ?? 0) !== 0) throw new Error(`读取 QQ 音乐歌单失败（code ${parsed.code}）`)
    const detail = parsed.cdlist?.[0] ?? {}
    const songs = Array.isArray(detail.songlist)
      ? detail.songlist.map(mapQQRawSongToOldInfo).filter((s: any) => s.songmid)
      : []
    const firstCover = pickFirstTrackCover(songs)
    if (firstCover) firstTrackCoverCache.set(`tx:${dirId}_${tid}`, firstCover)
    const img =
      firstCover ||
      normalizeCoverUrl(detail.logo) ||
      normalizeCoverUrl(detail.diss_cover) ||
      (dirId === '201' ? QQ_LIKED_FALLBACK_COVER : '')
    return {
      list: songs,
      page: 1,
      limit: Math.max(songs.length, 1),
      total: Number(detail.songnum ?? songs.length),
      source: 'tx',
      info: {
        name: String(detail.dissname ?? detail.name ?? 'QQ 音乐歌单'),
        desc: String(detail.desc ?? detail.description ?? ''),
        img,
        author: String(detail.nickname ?? detail.nick ?? 'QQ 音乐'),
        play_count: detail.visitnum ? formatPlayCount(detail.visitnum) : '',
      },
    }
  } catch (err) {
    throw lastError instanceof Error ? lastError : err
  }
}

/**
 * Fetch user's created and collected playlists from NetEase Cloud Music.
 */
export const fetchWyAccountPlaylists = async (
  cookie: string,
  existingUid?: string | number | null,
  forceRefresh = false
): Promise<{ uid: string; list: AccountPlaylistItem[] }> => {
  const trimmed = (cookie || '').trim()
  if (!trimmed) throw new Error('请先登录网易云音乐账号')

  let uid = existingUid ? String(existingUid) : ''
  if (!uid) {
    uid = String(await wyUserApi.getUid(trimmed, 0, { silent: true }))
  }

  if (!forceRefresh) {
    const cached = getCachedAccountPlaylists('wy', trimmed)
    if (cached) return { uid, list: cached }
  }

  const rawList = await wyUserApi.getUserPlaylists(uid, trimmed)
  const arr: Array<Record<string, any>> = Array.isArray(rawList) ? rawList : []

  const list: AccountPlaylistItem[] = arr
    .map((item) => {
      const creator = item.creator && typeof item.creator === 'object' ? item.creator : {}
      const ownerId = String(item.userId ?? creator.userId ?? '')
      const id = String(item.id ?? '')
      const cachedFirstCover = firstTrackCoverCache.get(`wy:${id}`) || ''
      const rawCover = normalizeCoverUrl(item.coverImgUrl ?? item.picUrl ?? '')
      return {
        id,
        rawId: id,
        source: 'wy' as const,
        name: String(item.name ?? '').trim(),
        author: String(creator.nickname ?? creator.name ?? '网易云音乐').trim(),
        img: cachedFirstCover || rawCover,
        desc: String(item.description ?? item.copywriter ?? '').trim(),
        playCount: Number(item.playCount ?? item.playcount ?? 0),
        trackCount: Number(item.trackCount ?? 0),
        subscribed: item.subscribed === true || (Boolean(ownerId) && ownerId !== uid),
        userId: item.userId ?? creator.userId,
      }
    })
    .filter((item) => /^\d+$/.test(item.id) && item.id !== '0' && item.name)
    .sort((a, b) => Number(isLikedPlaylistName(b.name)) - Number(isLikedPlaylistName(a.name)))

  setCachedAccountPlaylists('wy', trimmed, list)
  return { uid, list }
}

/**
 * Resolve first-track covers for QQ playlists in small concurrent batches so each playlist
 * displays its first song's album art as its icon without flooding QQ's API.
 */
export const hydrateQQPlaylistFirstCovers = async (
  items: AccountPlaylistItem[],
  cookie: string,
  onUpdate: (playlistId: string, coverUrl: string) => void,
  concurrency = 3
): Promise<void> => {
  const targets = items.filter((item) => item.source === 'tx' && item.trackCount > 0)
  if (!targets.length) return
  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length) {
      const current = targets[cursor++]
      if (!current) break
      const cover = await fetchQQPlaylistFirstTrackCover(
        { dirId: current.dirId, tid: current.tid },
        cookie
      ).catch(() => '')
      if (cover && cover !== current.img) {
        onUpdate(current.id, cover)
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
  await Promise.all(workers)
}

/**
 * Lightweight lookup for a NetEase playlist's first track album cover.
 */
export const fetchWyPlaylistFirstTrackCover = async (
  playlistId: string,
  cookie: string
): Promise<string> => {
  const id = String(playlistId || '').trim()
  if (!/^\d+$/.test(id)) return ''
  const cacheKey = `wy:${id}`
  if (firstTrackCoverCache.has(cacheKey)) {
    return firstTrackCoverCache.get(cacheKey) || ''
  }
  const trimmed = (cookie || '').trim()
  const effectiveCookie = trimmed || 'MUSIC_U='
  const csrfToken = (effectiveCookie.match(/(?:^|;\s*)__?csrf=([^;\s]+)/) || [])[1] || ''

  try {
    const req = httpFetch('https://music.163.com/weapi/v3/playlist/detail', {
      method: 'post',
      credentials: 'omit',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com/',
        cookie: effectiveCookie,
      },
      form: weapi({
        id,
        n: 5,
        s: 0,
        csrf_token: csrfToken,
      }),
    })
    const { statusCode, body } = await req.promise
    const parsed: Record<string, any> =
      typeof body === 'string'
        ? JSON.parse(body)
        : body && typeof body === 'object'
          ? (body as Record<string, any>)
          : {}
    if (statusCode !== 200 || Number(parsed.code) !== 200 || !parsed.playlist) return ''

    let cover = pickFirstTrackCover(parsed.playlist.tracks)
    if (!cover && Array.isArray(parsed.playlist.trackIds) && parsed.playlist.trackIds.length > 0) {
      const firstIds = parsed.playlist.trackIds
        .slice(0, 3)
        .map((t: any) => t?.id)
        .filter(Boolean)
      if (firstIds.length) {
        const detail = await wyMusicDetailApi.getList(firstIds).catch(() => null)
        cover = pickFirstTrackCover(detail?.list)
      }
    }
    if (cover) {
      firstTrackCoverCache.set(cacheKey, cover)
      return cover
    }
  } catch {
    // Ignore individual playlist cover errors and keep fallback cover
  }
  return ''
}

/**
 * Resolve first-track covers for NetEase playlists in small concurrent batches so each playlist
 * displays its first song's album art as its icon.
 */
export const hydrateWyPlaylistFirstCovers = async (
  items: AccountPlaylistItem[],
  cookie: string,
  onUpdate: (playlistId: string, coverUrl: string) => void,
  concurrency = 3
): Promise<void> => {
  const targets = items.filter((item) => item.source === 'wy' && item.trackCount > 0)
  if (!targets.length) return
  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length) {
      const current = targets[cursor++]
      if (!current) break
      const cover = await fetchWyPlaylistFirstTrackCover(current.rawId, cookie).catch(() => '')
      if (cover && cover !== current.img) {
        onUpdate(current.id, cover)
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
  await Promise.all(workers)
}
