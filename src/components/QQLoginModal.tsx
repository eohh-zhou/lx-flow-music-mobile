import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Modal, { type ModalType } from '@/components/common/Modal'
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview'
import CookieManager from '@react-native-cookies/cookies'
import { useFlowColors } from '@/theme/flow'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { toast } from '@/utils/tools'
import { clearWebViewCookiesForUrls, getWebViewCookies } from '@/utils/nativeModules/utils'
import {
  buildQQLoginUrl,
  classifyQQWebViewNavigation,
  getQQLoginSummary,
  hasQQAuthCookie,
  mergeQQCookies,
  QQ_COOKIE_CLEAR_URLS,
  QQ_COOKIE_READ_URLS,
  QQ_DESKTOP_UA,
  type CookieSourceEntry,
  type QQLoginMode,
} from '@/utils/qqLogin'

export interface QQLoginModalType {
  show: () => void
}

const POLL_INTERVAL_MS = 1200
const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const MODE_TABS: Array<{ id: QQLoginMode; label: string; tip: string }> = [
  {
    id: 'qq',
    label: 'QQ 账密登录',
    tip: '输入 QQ 号与密码，勾选底部协议后点击登录，登录成功会自动保存',
  },
  {
    id: 'web',
    label: 'QQ 音乐官网',
    tip: '完整版网页兜底（支持双指缩放）；如用微信账号也可在电脑端复制 Cookie 粘贴',
  },
]

const DOC_COOKIE_BRIDGE_JS = `
(function() {
  try {
    if (window.ReactNativeWebView && typeof document !== 'undefined') {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'qq_doc_cookie',
        url: String(location.href || ''),
        cookie: String(document.cookie || '')
      }));
    }
  } catch (e) {}
  return true;
})();
`

// On single-phone usage, graph.qq.com/connect/ opens on the QR scan view by default.
// Automatically click the official "账密登录" switcher once so the user lands directly
// on the QQ number + password form, and enlarge tap targets for mobile fingers.
const QQ_AUTO_PASSWORD_LOGIN_JS = `
(function() {
  try {
    if (location.hostname !== 'graph.qq.com') return true;

    if (!document.getElementById('__lx_qq_mobile_style')) {
      var style = document.createElement('style');
      style.id = '__lx_qq_mobile_style';
      style.textContent = [
        'html, body { max-width: 100vw !important; overflow-x: hidden !important; }',
        'button[dt-eid="em_bas_login_hl_web_password_submit"] { min-height: 44px !important; font-size: 16px !important; }',
        'button.login-mode-switcher__item { min-height: 40px !important; padding: 8px 12px !important; font-size: 14px !important; }',
        'label.password-login-panel__agreement { min-height: 44px !important; display: inline-flex !important; align-items: center !important; padding: 6px 4px !important; }',
        'input.q-checkbox__input { width: 20px !important; height: 20px !important; }'
      ].join('\\n');
      (document.head || document.documentElement).appendChild(style);
    }

    if (window.__lxAutoSwitchedQQPwd) return true;

    var attempts = 0;
    function trySwitchToPassword() {
      if (window.__lxAutoSwitchedQQPwd) return;
      attempts += 1;

      var pwdInput = document.querySelector('input[type="password"], input[placeholder*="密码"]');
      if (pwdInput && pwdInput.offsetParent !== null) {
        window.__lxAutoSwitchedQQPwd = true;
        return;
      }

      var btn = document.querySelector('button[dt-eid="em_bas_login_hl_web_pw_login"]');
      if (!btn) {
        var buttons = document.querySelectorAll('button, a');
        for (var i = 0; i < buttons.length; i++) {
          var text = (buttons[i].textContent || '').trim();
          if (text === '账密登录' || text === '密码登录') {
            btn = buttons[i];
            break;
          }
        }
      }

      if (btn && !btn.disabled) {
        window.__lxAutoSwitchedQQPwd = true;
        btn.click();
        return;
      }

      if (attempts < 28) {
        setTimeout(trySwitchToPassword, 250);
      }
    }

    trySwitchToPassword();
  } catch (e) {}
  return true;
})();
`

export default forwardRef<QQLoginModalType, {}>((_props, ref) => {
  const modalRef = useRef<ModalType>(null)
  const webViewRef = useRef<WebView>(null)
  const loggedInRef = useRef(false)
  const extractingRef = useRef(false)
  const currentUrlRef = useRef('')
  const docCookiesRef = useRef<Map<string, string>>(new Map())
  const openSeqRef = useRef(0)

  const [visible, setVisible] = useState(false)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<QQLoginMode>('qq')
  const [sessionKey, setSessionKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const c = useFlowColors()

  const activeUrl = useMemo(() => buildQQLoginUrl(mode), [mode])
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

  const startFreshSession = useCallback(async (nextMode: QQLoginMode, clearSession: boolean) => {
    const seq = ++openSeqRef.current
    loggedInRef.current = false
    extractingRef.current = false
    docCookiesRef.current.clear()
    currentUrlRef.current = buildQQLoginUrl(nextMode)
    setMode(nextMode)
    setLoadError('')
    setLoading(true)
    setReady(false)

    if (clearSession) {
      await clearWebViewCookiesForUrls(QQ_COOKIE_CLEAR_URLS).catch(() => false)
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
        // Clear stale qq.com WebView cookies so an expired session won't be auto-captured on open.
        void startFreshSession('qq', true)
      },
    }),
    [startFreshSession]
  )

  const collectCookies = useCallback(async (hintUrl?: string): Promise<string> => {
    const urls = Array.from(
      new Set([
        ...QQ_COOKIE_READ_URLS,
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

    return mergeQQCookies(sources)
  }, [])

  const extractCookies = useCallback(
    async (hintUrl: string, notifyIfMissing = false) => {
      if (loggedInRef.current || extractingRef.current) return
      extractingRef.current = true
      try {
        const cookieString = await collectCookies(hintUrl)
        if (hasQQAuthCookie(cookieString)) {
          loggedInRef.current = true
          const summary = getQQLoginSummary(cookieString)
          global.app_event['tx-cookie-set'](cookieString)
          const tag = summary.loginType === 'wechat' ? '微信账号' : summary.loginType === 'qq' ? 'QQ 账号' : '账号'
          toast(`QQ 音乐登录成功（${tag}），已自动保存 Cookie！`)
          handleClose()
          return
        }
        if (notifyIfMissing) {
          toast('尚未检测到 QQ 音乐登录态，请在页面完成登录后稍候再试')
        }
      } catch {
        if (notifyIfMissing) toast('获取 QQ 音乐 Cookie 失败，请重试')
      } finally {
        extractingRef.current = false
      }
    },
    [collectCookies, handleClose]
  )

  useEffect(() => {
    if (!visible || !ready) return
    const timer = setInterval(() => {
      if (loggedInRef.current) return
      const cur = currentUrlRef.current
      if (cur.includes('qq.com')) {
        webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
      }
      void extractCookies(cur, false)
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [visible, ready, extractCookies])

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      if (navState.url) currentUrlRef.current = navState.url
      setLoading(Boolean(navState.loading))
      if (navState.url && navState.url.includes('qq.com')) {
        void extractCookies(navState.url, false)
      }
    },
    [extractCookies]
  )

  const handleLoadEnd = useCallback(() => {
    setLoading(false)
    const cur = currentUrlRef.current
    if (mode === 'qq' && cur.includes('graph.qq.com')) {
      webViewRef.current?.injectJavaScript(QQ_AUTO_PASSWORD_LOGIN_JS)
    }
    if (cur.includes('qq.com')) {
      webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
      void extractCookies(cur, false)
    }
  }, [mode, extractCookies])

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data)
        if (payload?.type === 'qq_doc_cookie' && typeof payload.cookie === 'string') {
          const url = typeof payload.url === 'string' && payload.url ? payload.url : 'https://y.qq.com'
          if (payload.cookie.trim()) {
            docCookiesRef.current.set(url, payload.cookie)
          }
          void extractCookies(url, false)
        }
      } catch {
        // Ignore unrelated postMessage payloads from third-party login scripts.
      }
    },
    [extractCookies]
  )

  const handleShouldStartLoad = useCallback((request: { url: string }) => {
    const decision = classifyQQWebViewNavigation(request.url)
    if (decision.action === 'block') {
      if (decision.message) toast(decision.message)
      return false
    }
    return true
  }, [])

  const handleSwitchMode = useCallback(
    (nextMode: QQLoginMode) => {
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
            QQ 音乐登录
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
                void extractCookies(currentUrlRef.current || activeUrl, true)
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
              injectedJavaScript={mode === 'qq' ? QQ_AUTO_PASSWORD_LOGIN_JS : 'true;'}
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
              userAgent={QQ_DESKTOP_UA}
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
