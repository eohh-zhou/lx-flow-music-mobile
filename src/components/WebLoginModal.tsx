import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Modal, { type ModalType } from '@/components/common/Modal'
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview'
import CookieManager from '@react-native-cookies/cookies'
import { useFlowColors } from '@/theme/flow'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { toast } from '@/utils/tools'
import wyApi from '@/utils/musicSdk/wy/user'
import { clearWebViewCookiesForUrls, getWebViewCookies } from '@/utils/nativeModules/utils'
import type { CookieSourceEntry } from '@/utils/qqLogin'
import {
  buildWyLoginUrl,
  classifyWyWebViewNavigation,
  getWyLoginUserAgent,
  hasWyAuthCookie,
  mergeWyCookies,
  WY_COOKIE_CLEAR_URLS,
  WY_COOKIE_READ_URLS,
  type WyLoginMode,
} from '@/utils/wyLogin'

export interface WebLoginModalType {
  show: () => void
}

const POLL_INTERVAL_MS = 1200
const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const MODE_TABS: Array<{ id: WyLoginMode; label: string; tip: string }> = [
  {
    id: 'mobile',
    label: '手机号登录',
    tip: '请先勾选页面底部「同意」条款，再使用手机号验证码或密码登录（无需扫码）',
  },
  {
    id: 'web',
    label: '官网完整版',
    tip: '完整版网页兜底（支持双指缩放、邮箱/密码登录）',
  },
]

const DOC_COOKIE_BRIDGE_JS = `
(function() {
  try {
    if (window.ReactNativeWebView && typeof document !== 'undefined') {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'wy_doc_cookie',
        url: String(location.href || ''),
        cookie: String(document.cookie || '')
      }));
    }
  } catch (e) {}
  return true;
})();
`

// Keep the touch fix for NetEase mobile login page: prevents body capture touchmove
// from hijacking Yidun slider captcha, fixes tapping the terms checkbox, and enlarges
// tap targets on Android WebView.
const NETEASE_MOBILE_TOUCH_PATCH_JS = `
(function() {
  if (window.__lxNeteaseLoginTouchPatch) return true;
  window.__lxNeteaseLoginTouchPatch = true;

  var originalAddEventListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function(type, listener, options) {
    var isCapture = options === true || !!(options && options.capture);
    var isBodyTouchMove = type === 'touchmove' && isCapture && (this === document || this === document.body);
    if (isBodyTouchMove && typeof listener === 'function') {
      var wrappedListener = function(event) {
        var yidun = document.querySelector('.yidun');
        if (yidun && !yidun.contains(event.target)) return;
        return listener.call(this, event);
      };
      return originalAddEventListener.call(this, type, wrappedListener, options);
    }
    return originalAddEventListener.call(this, type, listener, options);
  };

  var touchStartX = 0;
  var touchStartY = 0;

  document.addEventListener('touchstart', function(event) {
    if (!event.touches || event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
  }, true);

  document.addEventListener('touchend', function(event) {
    if (!event.changedTouches || event.changedTouches.length !== 1) return;
    var touch = event.changedTouches[0];
    if (Math.abs(touch.clientX - touchStartX) > 10 || Math.abs(touch.clientY - touchStartY) > 10) return;

    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('a[href*="official-terms"]')) return;

    var clickable = target.closest('span,label,input[type="checkbox"]');
    if (!clickable) return;

    var terms = clickable.parentElement;
    if (
      !terms ||
      !terms.textContent ||
      terms.textContent.indexOf('同意') === -1 ||
      !terms.querySelector('a[href*="official-terms"]')
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    clickable.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window,
    }));
  }, true);

  return true;
})();
`

const NETEASE_MOBILE_STYLE_PATCH_JS = `
(function() {
  try {
    if (!document.getElementById('__lx_wy_mobile_style')) {
      var style = document.createElement('style');
      style.id = '__lx_wy_mobile_style';
      style.textContent = [
        'input[type="checkbox"] { min-width: 20px !important; min-height: 20px !important; }',
        'button { min-height: 40px !important; }'
      ].join('\\n');
      (document.head || document.documentElement).appendChild(style);
    }
  } catch (e) {}
  return true;
})();
`

export default forwardRef<WebLoginModalType, {}>((_props, ref) => {
  const modalRef = useRef<ModalType>(null)
  const webViewRef = useRef<WebView>(null)
  const loggedInRef = useRef(false)
  const checkingRef = useRef(false)
  const currentUrlRef = useRef('')
  const docCookiesRef = useRef<Map<string, string>>(new Map())
  const lastFailedCookieRef = useRef('')
  const openSeqRef = useRef(0)

  const [visible, setVisible] = useState(false)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<WyLoginMode>('mobile')
  const [sessionKey, setSessionKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const c = useFlowColors()

  const activeUrl = useMemo(() => buildWyLoginUrl(mode), [mode])
  const activeUserAgent = useMemo(() => getWyLoginUserAgent(mode), [mode])
  const activeTab = useMemo(() => MODE_TABS.find((item) => item.id === mode) ?? MODE_TABS[0], [mode])

  const handleModalHide = useCallback(() => {
    openSeqRef.current += 1
    setVisible(false)
    setReady(false)
  }, [])

  const handleClose = useCallback(() => {
    handleModalHide()
    modalRef.current?.setVisible(false)
  }, [handleModalHide])

  const startFreshSession = useCallback(async (nextMode: WyLoginMode, clearSession: boolean) => {
    const seq = ++openSeqRef.current
    loggedInRef.current = false
    checkingRef.current = false
    lastFailedCookieRef.current = ''
    docCookiesRef.current.clear()
    currentUrlRef.current = buildWyLoginUrl(nextMode)
    setMode(nextMode)
    setLoadError('')
    setLoading(true)
    setReady(false)

    if (clearSession) {
      await clearWebViewCookiesForUrls(WY_COOKIE_CLEAR_URLS).catch(() => false)
    }
    if (openSeqRef.current !== seq) return
    setSessionKey((k) => k + 1)
    setReady(true)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      show() {
        setVisible(true)
        modalRef.current?.setVisible(true)
        // Clear stale music.163.com WebView cookies only (never touch QQ/other domains).
        void startFreshSession('mobile', true)
      },
    }),
    [startFreshSession]
  )

  const collectCookies = useCallback(async (hintUrl?: string): Promise<string> => {
    const urls = Array.from(
      new Set([
        ...WY_COOKIE_READ_URLS,
        ...(hintUrl && /^https?:\/\//i.test(hintUrl) ? [hintUrl] : []),
      ])
    )
    const sources: CookieSourceEntry[] = []

    const nativeRawMap = await getWebViewCookies(urls).catch(() => ({} as Record<string, string>))
    let hasNativeRaw = false
    for (const url of urls) {
      const raw = nativeRawMap[url]
      if (raw) {
        hasNativeRaw = true
        sources.push({ url, raw })
      }
    }

    if (!hasNativeRaw) {
      const fallbackEntries = await Promise.all(
        urls.map(async (url) => {
          try {
            const cookies = await CookieManager.get(url, true)
            return { url, cookies: cookies as Record<string, { name?: string; value?: string }> }
          } catch {
            return { url }
          }
        })
      )
      sources.push(...fallbackEntries)
    }

    for (const [url, raw] of docCookiesRef.current.entries()) {
      if (raw) sources.push({ url, raw })
    }

    return mergeWyCookies(sources)
  }, [])

  const extractAndVerifyCookies = useCallback(
    async (hintUrl: string, notifyIfMissing = false) => {
      if (loggedInRef.current || checkingRef.current) return
      checkingRef.current = true
      let candidateCookie = ''
      try {
        const cookieString = await collectCookies(hintUrl)
        candidateCookie = cookieString
        if (!hasWyAuthCookie(cookieString)) {
          if (notifyIfMissing) {
            toast('尚未检测到网易云音乐登录态（MUSIC_U），请在页面完成登录后重试')
          }
          return
        }
        if (!notifyIfMissing && cookieString === lastFailedCookieRef.current) {
          return
        }

        await wyApi.getUid(cookieString, 0, { silent: true })

        loggedInRef.current = true
        global.app_event['wy-cookie-set'](cookieString)
        toast('网易云音乐登录成功，已自动保存 Cookie！')
        handleClose()
      } catch {
        if (candidateCookie) lastFailedCookieRef.current = candidateCookie
        if (notifyIfMissing) {
          toast('网易云登录态验证未通过，请确认页面已登录成功或稍后重试')
        }
      } finally {
        checkingRef.current = false
      }
    },
    [collectCookies, handleClose]
  )

  useEffect(() => {
    if (!visible || !ready) return
    const timer = setInterval(() => {
      if (loggedInRef.current) return
      const cur = currentUrlRef.current
      if (cur.includes('163.com')) {
        webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
      }
      void extractAndVerifyCookies(cur, false)
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [visible, ready, extractAndVerifyCookies])

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      if (navState.url) currentUrlRef.current = navState.url
      setLoading(Boolean(navState.loading))
      if (navState.url && navState.url.includes('163.com')) {
        void extractAndVerifyCookies(navState.url, false)
      }
    },
    [extractAndVerifyCookies]
  )

  const handleLoadEnd = useCallback(() => {
    setLoading(false)
    const cur = currentUrlRef.current
    if (mode === 'mobile') {
      webViewRef.current?.injectJavaScript(NETEASE_MOBILE_STYLE_PATCH_JS)
    }
    if (cur.includes('163.com')) {
      webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
      void extractAndVerifyCookies(cur, false)
    }
  }, [mode, extractAndVerifyCookies])

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data)
        if (payload?.type === 'wy_doc_cookie' && typeof payload.cookie === 'string') {
          const url = typeof payload.url === 'string' && payload.url ? payload.url : 'https://music.163.com'
          if (payload.cookie.trim()) {
            docCookiesRef.current.set(url, payload.cookie)
          }
          void extractAndVerifyCookies(url, false)
        }
      } catch {
        // Ignore unrelated postMessage payloads from page scripts.
      }
    },
    [extractAndVerifyCookies]
  )

  const handleShouldStartLoad = useCallback((request: { url: string }) => {
    const decision = classifyWyWebViewNavigation(request.url)
    if (decision.action === 'block') {
      if (decision.message) toast(decision.message)
      return false
    }
    return true
  }, [])

  const handleSwitchMode = useCallback(
    (nextMode: WyLoginMode) => {
      if (nextMode === mode && !loadError) return
      void startFreshSession(nextMode, false)
    },
    [mode, loadError, startFreshSession]
  )

  const handleReload = useCallback(() => {
    setLoadError('')
    setLoading(true)
    if (webViewRef.current) {
      webViewRef.current.reload()
    } else {
      void startFreshSession(mode, false)
    }
  }, [mode, startFreshSession])

  return (
    <Modal
      ref={modalRef}
      onHide={handleModalHide}
      statusBarTranslucent={false}
      statusBarPadding={false}
      bgHide={false}
    >
      <View style={[styles.container, { backgroundColor: c.bg }]}>
        <View
          style={[
            styles.header,
            {
              backgroundColor: c.bg,
              borderBottomColor: c.line,
            },
          ]}
        >
          <TouchableOpacity onPress={handleClose} hitSlop={HIT_SLOP} style={styles.iconBtn}>
            <Icon name="chevron-left" size={24} color={c.text} />
          </TouchableOpacity>
          <Text size={16} color={c.text} style={{ fontWeight: '700', flex: 1, textAlign: 'center' }} numberOfLines={1}>
            网易云音乐登录
          </Text>
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={handleReload}
              hitSlop={HIT_SLOP}
              style={[styles.smallBtn, { backgroundColor: c.glass }]}
            >
              <Text size={12} color={c.text}>
                刷新
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
                void extractAndVerifyCookies(currentUrlRef.current || activeUrl, true)
              }}
              hitSlop={HIT_SLOP}
              style={[styles.confirmBtn, { backgroundColor: c.accentSoft }]}
            >
              <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
                已完成登录
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={[styles.tabBar, { backgroundColor: c.bg, borderBottomColor: c.line }]}>
          <View style={styles.tabRow}>
            {MODE_TABS.map((tab) => {
              const active = tab.id === mode
              return (
                <TouchableOpacity
                  key={tab.id}
                  onPress={() => handleSwitchMode(tab.id)}
                  hitSlop={HIT_SLOP}
                  style={[
                    styles.tabPill,
                    {
                      backgroundColor: active ? c.accentSoft : c.glass,
                      borderColor: active ? c.accent : c.line,
                    },
                  ]}
                >
                  <Text size={13} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
          <Text size={11} color={c.muted} numberOfLines={2}>
            {activeTab.tip}
          </Text>
        </View>

        <View style={styles.webWrap}>
          {visible && ready ? (
            <WebView
              key={sessionKey}
              ref={webViewRef}
              source={{ uri: activeUrl }}
              originWhitelist={['*']}
              onShouldStartLoadWithRequest={handleShouldStartLoad}
              onNavigationStateChange={handleNavigationStateChange}
              onLoadStart={() => {
                setLoading(true)
                setLoadError('')
              }}
              onLoadEnd={handleLoadEnd}
              onMessage={handleMessage}
              onError={(syntheticEvent) => {
                const desc = syntheticEvent.nativeEvent?.description || '页面加载失败，请检查网络后重试'
                setLoading(false)
                setLoadError(desc)
              }}
              injectedJavaScriptBeforeContentLoaded={mode === 'mobile' ? NETEASE_MOBILE_TOUCH_PATCH_JS : undefined}
              injectedJavaScript={mode === 'mobile' ? NETEASE_MOBILE_STYLE_PATCH_JS : 'true;'}
              javaScriptEnabled
              javaScriptCanOpenWindowsAutomatically
              setSupportMultipleWindows={false}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
              nestedScrollEnabled
              mixedContentMode="compatibility"
              scalesPageToFit={mode === 'web'}
              setBuiltInZoomControls={mode === 'web'}
              setDisplayZoomControls={false}
              userAgent={activeUserAgent}
            />
          ) : (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={c.accent} />
              <Text size={12} color={c.muted} style={{ marginTop: 8 }}>
                正在准备安全登录环境...
              </Text>
            </View>
          )}

          {loading && !loadError && ready ? (
            <View pointerEvents="none" style={[styles.loadingBar, { backgroundColor: c.card, borderColor: c.line }]}>
              <ActivityIndicator size="small" color={c.accent} />
              <Text size={11} color={c.muted} style={{ marginLeft: 6 }}>
                正在加载登录页面...
              </Text>
            </View>
          ) : null}

          {loadError ? (
            <View style={[styles.errorOverlay, { backgroundColor: c.bg }]}>
              <Text size={14} color={c.text} style={{ fontWeight: '700', marginBottom: 6 }}>
                登录页面加载失败
              </Text>
              <Text size={12} color={c.muted} style={{ textAlign: 'center', marginBottom: 14 }}>
                {loadError}
              </Text>
              <View style={styles.errorActions}>
                <TouchableOpacity onPress={handleReload} style={[styles.retryBtn, { backgroundColor: c.accent }]}>
                  <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                    重新加载
                  </Text>
                </TouchableOpacity>
                {mode !== 'web' ? (
                  <TouchableOpacity
                    onPress={() => handleSwitchMode('web')}
                    style={[styles.retryBtn, { backgroundColor: c.glass }]}
                  >
                    <Text size={13} color={c.text}>
                      切换官网完整版
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  )
})

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  smallBtn: {
    minHeight: 38,
    minWidth: 52,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tabPill: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webWrap: {
    flex: 1,
    position: 'relative',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBar: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  errorOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  retryBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
