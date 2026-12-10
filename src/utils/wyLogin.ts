import { parseCookieString, type CookieSourceEntry, type NavigationDecision } from './qqLogin'

export type WyLoginMode = 'mobile' | 'web'

export const WY_MOBILE_LOGIN_URL = 'https://music.163.com/m/login'
export const WY_WEB_LOGIN_URL = 'https://music.163.com/'

export const WY_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
export const WY_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export const WY_COOKIE_READ_URLS = [
  'https://163.com',
  'https://music.163.com',
  'https://music.163.com/m/login',
  'https://interface.music.163.com',
  'https://interface3.music.163.com',
]

export const WY_COOKIE_CLEAR_URLS = [
  ...WY_COOKIE_READ_URLS,
  'https://m.music.163.com',
  'https://reg.163.com',
  'https://dl.reg.163.com',
]

const AUTH_COOKIE_NAMES = new Set(['MUSIC_U', '__csrf', 'S_INFO', 'P_INFO', 'NMTID'])

export const buildWyLoginUrl = (mode: WyLoginMode): string =>
  mode === 'web' ? WY_WEB_LOGIN_URL : WY_MOBILE_LOGIN_URL

export const getWyLoginUserAgent = (mode: WyLoginMode): string =>
  mode === 'web' ? WY_DESKTOP_UA : WY_MOBILE_UA

const isPreferredMusic163Host = (url?: string): boolean => {
  if (!url) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'music.163.com' || host.endsWith('.music.163.com')
  } catch {
    return /:\/\/(?:[^/]+\.)?music\.163\.com(?:\/|$)/i.test(url)
  }
}

/**
 * Safely merge raw Cookie strings across 163.com / music.163.com / interface.music.163.com
 * and document.cookie, preserving HttpOnly MUSIC_U and preferring music.163.com values.
 */
export const mergeWyCookies = (sources: CookieSourceEntry[]): string => {
  const merged = new Map<string, { value: string; preferred: boolean }>()

  for (const source of sources) {
    const preferred = isPreferredMusic163Host(source.url)
    const entries: Array<[string, string]> = []

    if (source.raw) {
      for (const [k, v] of parseCookieString(source.raw).entries()) {
        entries.push([k, v])
      }
    }
    if (source.cookies) {
      for (const item of Object.values(source.cookies)) {
        if (!item?.name || item.value == null) continue
        const name = String(item.name).trim()
        const value = String(item.value).trim()
        if (name && value) entries.push([name, value])
      }
    }

    for (const [name, value] of entries) {
      const prev = merged.get(name)
      if (!prev) {
        merged.set(name, { value, preferred })
        continue
      }

      if (AUTH_COOKIE_NAMES.has(name)) {
        if (preferred || !prev.preferred) {
          merged.set(name, { value, preferred })
        }
        continue
      }

      if (preferred || !prev.preferred) {
        merged.set(name, { value, preferred })
      }
    }
  }

  return Array.from(merged.entries())
    .map(([name, item]) => `${name}=${item.value}`)
    .join('; ')
}

export const hasWyAuthCookie = (cookie: string): boolean => {
  const cookies = parseCookieString(cookie)
  const musicU = cookies.get('MUSIC_U') || ''
  return musicU.length >= 10
}

export const classifyWyWebViewNavigation = (url: string): NavigationDecision => {
  const trimmed = (url || '').trim()
  if (!trimmed) return { action: 'allow' }

  const lower = trimmed.toLowerCase()
  if (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('about:') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:')
  ) {
    return { action: 'allow' }
  }

  if (lower.startsWith('orpheus://') || lower.startsWith('neteasemusic://')) {
    return {
      action: 'block',
      message: '已阻止跳转网易云客户端，请直接在当前页面完成网页登录',
    }
  }

  if (
    lower.startsWith('weixin://') ||
    lower.startsWith('mqqapi://') ||
    lower.startsWith('wtloginmqq://') ||
    lower.startsWith('intent://')
  ) {
    return {
      action: 'block',
      message: '已阻止跳转外部应用，请使用手机号验证码登录或切换到官网完整版',
    }
  }

  return {
    action: 'block',
    message: '已拦截不支持的跳转协议，请留在当前页面继续登录',
  }
}
