import { httpFetch } from '../../request'

export const BILIBILI_HEADERS = {
  Referer: 'https://www.bilibili.com/',
  Origin: 'https://www.bilibili.com',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
}

const fail = (code) => {
  throw new Error(`bilibili__error_${code}`)
}

const isBilibiliHost = (host) => /(^|\.)bilibili\.com$/.test(host) || host === 'b23.tv'

const extractUrl = (text) => {
  const str = String(text ?? '')
  const match =
    str.match(/https?:\/\/[^\s<>"，。；）】]+/i) ??
    str.match(/(?:^|\s)((?:[\w-]+\.)*(?:bilibili\.com|b23\.tv)\/[^\s<>"，。；）】]+)/i)
  if (!match) return null
  const value = (match[1] ?? match[0]).trim().replace(/[),;\]}]+$/, '')
  try {
    const url = new URL((/^https?:\/\//i.test(value) ? '' : 'https://') + value)
    return isBilibiliHost(url.hostname) ? url : null
  } catch {
    return null
  }
}

export const isBilibiliListInput = (text) => {
  const str = String(text ?? '')
  return (
    /(^|[\s/])(?:BV[\da-z]{10}|av\d+)(?:$|[\s/?#])/i.test(str) ||
    /^(fav|season|series|video):/.test(str) ||
    !!extractUrl(str)
  )
}

export const parseBilibiliListInput = (raw) => {
  const text = String(raw ?? '').trim()
  if (/^\d+$/.test(text)) return { type: 'fav', id: text, key: `fav:${text}` }
  let match = /^(fav):(\d+)$/.exec(text)
  if (match) return { type: match[1], id: match[2], key: text }
  match = /^(season|series):(\d+):(\d+)$/.exec(text)
  if (match) return { type: match[1], mid: match[2], id: match[3], key: text }
  match = /^(?:video:)?(BV[\da-z]{10}|av\d+)$/i.exec(text)
  if (match) {
    const id = /^av/i.test(match[1]) ? match[1].toLowerCase() : 'BV' + match[1].slice(2)
    return { type: 'video', id, key: `video:${id}` }
  }

  const url = extractUrl(text)
  if (!url || url.username || url.password || !isBilibiliHost(url.hostname)) return fail('input')
  if (url.hostname === 'b23.tv') return { type: 'short', url: url.href }

  const params = url.searchParams
  let type
  let id
  let mid
  if (/^\d+$/.test(params.get('fid') ?? '')) {
    type = 'fav'
    id = params.get('fid')
  } else if ((match = /\/(?:medialist\/detail\/ml|list\/ml|playlist\/pl)(\d+)/i.exec(url.pathname))) {
    type = 'fav'
    id = match[1]
  } else if ((match = /\/(\d+)\/(?:channel\/(collectiondetail|seriesdetail)|lists\/(\d+))/.exec(url.pathname))) {
    mid = match[1]
    type = match[2] === 'seriesdetail' || params.get('type') === 'series' ? 'series' : 'season'
    id = match[3] ?? params.get('sid')
  } else if (
    (match = /\/medialist\/play\/(\d+)/.exec(url.pathname)) &&
    ['space_collection', 'space_series'].includes(params.get('business') ?? '')
  ) {
    mid = match[1]
    type = params.get('business') === 'space_series' ? 'series' : 'season'
    id = params.get('business_id')
  } else if ((match = /^\/list\/(\d+)\/?$/.exec(url.pathname))) {
    mid = match[1]
    type = params.get('type') === 'season' || params.get('business') === 'space_collection' ? 'season' : 'series'
    id = params.get('sid')
  } else if ((match = /\/video\/(BV[\da-z]{10}|av\d+)(?:\/|$)/i.exec(url.pathname))) {
    return parseBilibiliListInput(match[1])
  }

  if (!type || !/^\d+$/.test(id ?? '')) return fail('input')
  return { type, id, mid, key: mid ? `${type}:${mid}:${id}` : `${type}:${id}` }
}

export const resolveBilibiliListId = async (raw) => {
  let input = parseBilibiliListInput(raw)
  for (let i = 0; input.type === 'short' && i < 5; i++) {
    const resp = await httpFetch(input.url, {
      headers: BILIBILI_HEADERS,
      timeout: 15000,
    }).promise
    const location = resp.headers?.location || resp.url
    if (!location) return fail('input')
    const url = new URL(location, input.url)
    if (!isBilibiliHost(url.hostname) || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      return fail('input')
    }
    input = parseBilibiliListInput(url.href)
  }
  if (input.type === 'short') return fail('input')
  return input.key
}

let cachedBuvid = ''
const ensureBuvidCookie = async () => {
  if (cachedBuvid) return cachedBuvid
  try {
    const resp = await httpFetch('https://api.bilibili.com/x/frontend/finger/spi', {
      headers: BILIBILI_HEADERS,
      timeout: 10000,
    }).promise
    const b3 = resp?.body?.data?.b_3
    const b4 = resp?.body?.data?.b_4
    if (b3) {
      cachedBuvid = b4 ? `buvid3=${b3}; buvid4=${b4}` : `buvid3=${b3}`
      return cachedBuvid
    }
  } catch {
    // fallback synthetic buvid3
  }
  cachedBuvid = `buvid3=${Date.now().toString(16).toUpperCase()}-LXFLOW-INFOC`
  return cachedBuvid
}

export const getBilibiliData = async (path, params = {}, { headers = {}, timeout = 15000, withBuvid = false } = {}) => {
  const query = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')
  const extraHeaders = { ...BILIBILI_HEADERS, ...headers }
  if (withBuvid && !extraHeaders.Cookie) {
    extraHeaders.Cookie = await ensureBuvidCookie()
  }
  const url = query ? `https://api.bilibili.com${path}?${query}` : `https://api.bilibili.com${path}`
  const { statusCode, body } = await httpFetch(url, {
    headers: extraHeaders,
    timeout,
  }).promise

  if (statusCode === 412 || statusCode === 429 || [-352, -412].includes(body?.code)) return fail('rate_limit')
  if ([-101, -111, -403, 72010017].includes(body?.code)) return fail('private')
  if (statusCode === 404 || body?.code === -404) return fail('missing')
  if (statusCode !== 200 || body?.code !== 0 || !body.data) return fail('request')
  return body.data
}

export const getVideoInfo = async (id, options) =>
  getBilibiliData('/x/web-interface/view', /^av/i.test(id) ? { aid: id.slice(2) } : { bvid: id }, options)

export const parseMusicId = (songmid) => {
  const match = /^(BV[\da-z]{10})_(\d+)$/i.exec(String(songmid ?? ''))
  if (!match || Number(match[2]) < 1) return fail('missing')
  return { bvid: 'BV' + match[1].slice(2), page: Number(match[2]) }
}

export const normalizeImage = (url) =>
  typeof url === 'string' ? url.replace(/^http:/i, 'https:').replace(/^\/\//, 'https://') : ''

export const stripHtml = (text) => String(text ?? '').replace(/<[^>]+>/g, '').trim()

const noise =
  /(?:\b(?:4k|8k|1080p|720p|60fps)+\b|\b(?:hi-res|hifi|mv|pv)\b|高音质|高音質|无损音质|無損音質|无损|無損|超清|高清|完整版|官方音源|官方音乐视频|动态歌词|動態歌詞|歌词版|歌詞版|中英字幕|中文字幕)/gi

const cleanTitle = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .replace(/【[^】]*】|\[[^\]]*\]/g, (part) =>
      part.replace(noise, '').replace(/[【】[\]\s]/g, '') ? part : ''
    )
    .replace(noise, '')
    .replace(/^\s*(?:P\s*)?\d{1,3}\s*[.、:：)-]\s*/i, '')
    .replace(/^[\s|:：\-—]+|[\s|:：\-—]+$/g, '')
    .trim()

export const parseTrackMetadata = (rawTitle, context = '', fallbackUploader = '') => {
  const title = cleanTitle(stripHtml(rawTitle))
  const quoted = /《([^》]+)》/.exec(title)
  if (quoted) {
    const prefix = cleanTitle(title.slice(0, quoted.index))
    const singer =
      prefix.length <= 40 && !/[,，。!！?？:：]|翻唱|cover|原唱|这首|這首|保证|保證|只要|爱上|愛上|前奏/i.test(prefix)
        ? prefix
        : fallbackUploader
    return { name: quoted[1].trim(), singer: singer || fallbackUploader }
  }
  const divided = /^(.{1,40}?)\s+[-–—|]\s+(.+)$/.exec(title) ?? /^([^-]{1,20})-(.+)$/.exec(title)
  if (divided) return { name: divided[2].trim(), singer: divided[1].trim() }
  const artist = /(?:^|【|\[)([^【】[\]\n]{1,24}?)(?:歌曲合集|音乐合集|音樂合集|金曲精选|金曲精選|精选|精選)/.exec(
    context
  )?.[1]
  const parsedSinger =
    artist && !/音质|音質|单曲|單曲|中文|华语|華語|经典|經典|值得|首|流行|热门|熱門/.test(artist)
      ? cleanTitle(artist)
      : fallbackUploader
  return { name: title || stripHtml(rawTitle), singer: parsedSinger || fallbackUploader }
}

export const pickAudioUrl = (dashAudioList = []) => {
  const candidates = (Array.isArray(dashAudioList) ? dashAudioList : [])
    .filter((item) => (item?.mimeType ?? item?.mime_type ?? 'audio/mp4') === 'audio/mp4' && (item?.baseUrl ?? item?.base_url))
    .sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))
  const audio = candidates[0]
  if (!audio) return ''
  const urls = [audio.baseUrl ?? audio.base_url, ...(audio.backupUrl ?? audio.backup_url ?? [])].filter((url) => {
    try {
      return /^https?:$/.test(new URL(url).protocol)
    } catch {
      return false
    }
  })
  const isOrigin = (url) => {
    try {
      return /^upos-/.test(new URL(url).hostname)
    } catch {
      return false
    }
  }
  return urls.find((url) => url.startsWith('https://') && isOrigin(url)) ?? urls.find(isOrigin) ?? urls[0] ?? ''
}

export const parseDurationText = (raw) => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw))
  const parts = String(raw ?? '')
    .trim()
    .split(':')
    .map((p) => Number(p))
  if (parts.some((n) => !Number.isFinite(n))) return 0
  return parts.reduce((total, n) => total * 60 + n, 0)
}
