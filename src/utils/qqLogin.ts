export type QQLoginMode = 'qq' | 'wechat' | 'web'

export const QQ_PROFILE_URL = 'https://y.qq.com/n/ryqq/profile'
export const QQ_CONNECT_APPID = '100497308'
export const QQ_WECHAT_APPID = 'wx48db31d50e334801'

export const QQ_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export const QQ_COOKIE_READ_URLS = [
  'https://qq.com',
  'https://y.qq.com',
  'https://y.qq.com/n/ryqq/profile',
  'https://u.y.qq.com',
  'https://c.y.qq.com',
  'https://i.y.qq.com',
]

export const QQ_COOKIE_CLEAR_URLS = [
  ...QQ_COOKIE_READ_URLS,
  'https://graph.qq.com',
  'https://xui.ptlogin2.qq.com',
  'https://ssl.ptlogin2.qq.com',
  'https://ptlogin2.qq.com',
  'https://open.weixin.qq.com',
]

const IDENTITY_COOKIE_NAMES = new Set(['uin', 'p_uin', 'wxuin', 'qqmusic_uin', 'p_luin', 'lwxuin'])
const AUTH_KEY_COOKIE_NAMES = new Set([
  'qm_keyst',
  'qqmusic_key',
  'p_skey',
  'skey',
  'psrf_qqaccess_token',
  'wxrefresh_token',
])
const FALLBACK_ID_COOKIE_NAMES = ['euin', 'wxopenid', 'psrf_qqopenid']
const PRIMARY_IDENTITY_COOKIE_NAMES = ['uin', 'p_uin', 'wxuin', 'qqmusic_uin', 'p_luin', 'lwxuin']

export interface CookieSourceEntry {
  url?: string
  raw?: string
  cookies?: Record<string, { name?: string; value?: string }>
}

export interface QQLoginSummary {
  uin: string
  loginType: 'qq' | 'wechat' | 'unknown'
}

export interface NavigationDecision {
  action: 'allow' | 'block'
  message?: string
}

/**
 * Build the official QQ Music web login URL for each login mode:
 * - 'qq': QQ Connect standalone page (supports QQ password login & QR scan, responsive on mobile)
 * - 'wechat': WeChat QR connect page directly targeting QQ Music's wx_redirect callback
 * - 'web': Full QQ Music profile page as a universal fallback
 */
export const buildQQLoginUrl = (mode: QQLoginMode): string => {
  if (mode === 'web') return QQ_PROFILE_URL

  if (mode === 'wechat') {
    const redirectUri = `https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=${encodeURIComponent(QQ_PROFILE_URL)}`
    const query = [
      ['appid', QQ_WECHAT_APPID],
      ['redirect_uri', redirectUri],
      ['response_type', 'code'],
      ['scope', 'snsapi_login'],
      ['state', 'STATE'],
    ]
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&')
    return `https://open.weixin.qq.com/connect/qrconnect?${query}#wechat_redirect`
  }

  // Matches y.qq.com's official graph.qq.com/connect SDK: redirect_uri is decoded twice by connect-next.
  const redirectUri = `https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=${encodeURIComponent(QQ_PROFILE_URL)}`
  const query = [
    ['appid', QQ_CONNECT_APPID],
    ['redirect_uri', encodeURIComponent(redirectUri)],
    ['scope', 'get_user_info,get_app_friends'],
    ['response_type', 'code'],
    ['state', 'state'],
    ['redirect_type', 'self'],
  ]
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')
  return `https://graph.qq.com/connect/?${query}`
}

export const parseCookieString = (raw: string | null | undefined): Map<string, string> => {
  const result = new Map<string, string>()
  if (!raw || typeof raw !== 'string') return result
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const name = part.slice(0, eqIdx).trim()
    const value = part.slice(eqIdx + 1).trim()
    if (!name || !value) continue
    result.set(name, value)
  }
  return result
}

export const normalizeQQUin = (value: string | undefined): string => {
  if (!value) return '0'
  const normalized = value.trim().replace(/^o/i, '').replace(/^0+(?=\d)/, '')
  return /^\d{5,}$/.test(normalized) ? normalized : '0'
}

const isPreferredYQQHost = (url?: string): boolean => {
  if (!url) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'y.qq.com' || host.endsWith('.y.qq.com')
  } catch {
    return /:\/\/(?:[^/]+\.)?y\.qq\.com(?:\/|$)/i.test(url)
  }
}

/**
 * Safely merge cookies across qq.com, y.qq.com, u.y.qq.com, c.y.qq.com and document.cookie
 * without letting empty/zero values overwrite valid login identity or auth keys.
 */
export const mergeQQCookies = (sources: CookieSourceEntry[]): string => {
  const merged = new Map<string, { value: string; preferred: boolean }>()

  for (const source of sources) {
    const preferred = isPreferredYQQHost(source.url)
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

      if (IDENTITY_COOKIE_NAMES.has(name)) {
        const currentUin = normalizeQQUin(value)
        const prevUin = normalizeQQUin(prev.value)
        if (currentUin !== '0' && prevUin === '0') {
          merged.set(name, { value, preferred })
        } else if (currentUin === '0' && prevUin !== '0') {
          continue
        } else if (preferred && !prev.preferred) {
          merged.set(name, { value, preferred })
        } else if (preferred === prev.preferred) {
          merged.set(name, { value, preferred })
        }
        continue
      }

      if (AUTH_KEY_COOKIE_NAMES.has(name)) {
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

export const hasQQAuthCookie = (cookie: string): boolean => {
  const cookies = parseCookieString(cookie)
  const key = cookies.get('qm_keyst') || cookies.get('qqmusic_key') || ''
  if (key.length < 6) return false

  for (const name of PRIMARY_IDENTITY_COOKIE_NAMES) {
    if (normalizeQQUin(cookies.get(name)) !== '0') return true
  }
  for (const name of FALLBACK_ID_COOKIE_NAMES) {
    const val = cookies.get(name)
    if (val && val.length >= 4) return true
  }
  return false
}

export const getQQLoginSummary = (cookie: string): QQLoginSummary => {
  const cookies = parseCookieString(cookie)
  let uin = ''
  for (const name of PRIMARY_IDENTITY_COOKIE_NAMES) {
    const normalized = normalizeQQUin(cookies.get(name))
    if (normalized !== '0') {
      uin = normalized
      break
    }
  }
  const loginType = cookies.get('login_type') || ''
  const tmeLoginType = cookies.get('tmeLoginType') || ''
  const acctype = cookies.get('acctype') || ''
  // Note: QQ Music uses login_type=2 / acctype=wx / tmeLoginType=1 for WeChat,
  // and login_type=1 / acctype=qc / tmeLoginType=2 for QQ.
  const isWechat =
    loginType === '2' ||
    tmeLoginType === '1' ||
    acctype === 'wx' ||
    Boolean(cookies.get('wxuin') && normalizeQQUin(cookies.get('wxuin')) !== '0') ||
    Boolean(cookies.get('wxopenid'))
  const isQQ =
    !isWechat &&
    (loginType === '1' ||
      tmeLoginType === '2' ||
      acctype === 'qc' ||
      Boolean(cookies.get('psrf_qqopenid')) ||
      Boolean(uin))

  return {
    uin,
    loginType: isWechat ? 'wechat' : isQQ ? 'qq' : 'unknown',
  }
}

export const classifyQQWebViewNavigation = (url: string): NavigationDecision => {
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

  if (
    lower.startsWith('wtloginmqq://') ||
    lower.startsWith('mqqapi://') ||
    lower.startsWith('mqq://') ||
    lower.startsWith('mqqopensdkapi://') ||
    lower.startsWith('tim://')
  ) {
    return {
      action: 'block',
      message: '已阻止跳转手机 QQ，请直接在当前页面使用「账密登录」或扫码完成登录',
    }
  }

  if (lower.startsWith('weixin://') || lower.startsWith('qqmusic://') || lower.startsWith('intent://')) {
    return {
      action: 'block',
      message: '已阻止打开外部应用，请在当前登录页完成登录',
    }
  }

  return {
    action: 'block',
    message: '已拦截不支持的跳转协议，请留在当前页面继续登录',
  }
}
