import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Modal, { type ModalType } from '@/components/common/Modal'
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview'
import CookieManager from '@react-native-cookies/cookies'
import { useFlowColors } from '@/theme/flow'
import { useStatusbarHeight } from '@/store/common/hook'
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

const MODE_TABS: Array<{ id: QQLoginMode; label: string; tip: string }> = [
  {
    id: 'qq',
    label: 'QQ 登录',
    tip: '支持切换到「账密登录」输入 QQ 号密码，或扫码授权，登录后自动保存',
  },
  {
    id: 'wechat',
    label: '微信扫码',
    tip: '请使用微信扫一扫授权登录（可用另一台设备扫描），扫码后自动保存',
  },
  {
    id: 'web',
    label: '官网完整版',
    tip: '完整版 QQ 音乐网页，支持双指缩放，登录完成后将自动检测并保存',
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

const MOBILE_VIEWPORT_PATCH_JS = `
(function() {
  try {
    var existing = document.querySelector('meta[name="viewport"]');
    if (!existing) {
      var meta = document.createElement('meta');
      meta.name = 'viewport';
      meta.content = 'width=device-width, initial-scale=1.0, maximum-scale=2.0, user-scalable=yes';
      (document.head || document.documentElement).appendChild(meta);
    }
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
  const statusBarHeight = useStatusbarHeight()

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

    // 1. Primary path: read raw Cookie strings directly from Android WebView CookieManager
    // (preserves HttpOnly cookies like qm_keyst and avoids @react-native-cookies HttpCookie.parse crashes).
    const nativeRawMap = await getWebViewCookies(urls).catch(() => ({} as Record<string, string>))
    let hasNativeRaw = false
    for (const url of urls) {
      const raw = nativeRawMap[url]
      if (raw) {
        hasNativeRaw = true
        sources.push({ url, raw })
      }
    }

    // 2. Fallback path: query @react-native-cookies/cookies per URL when running on an older native shell.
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

    // 3. Supplement with document.cookie captured from y.qq.com pages inside the WebView.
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

  // Periodically poll cookies while the modal is open: QQ Music writes qm_keyst via
  // asynchronous XHR on wx_redirect.html, which may not trigger another navigation event.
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
    if (mode !== 'web') {
      webViewRef.current?.injectJavaScript(MOBILE_VIEWPORT_PATCH_JS)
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
    <Modal ref={modalRef} onHide={handleModalHide} statusBarPadding={false} bgHide={false}>
      <View style={[styles.container, { backgroundColor: c.bg }]}>
        <View
          style={[
            styles.header,
            {
              height: 52 + statusBarHeight,
              paddingTop: statusBarHeight,
              backgroundColor: c.bg,
              borderBottomColor: c.line,
            },
          ]}
        >
          <TouchableOpacity onPress={handleClose} style={styles.iconBtn}>
            <Icon name="chevron-left" size={22} color={c.text} />
          </TouchableOpacity>
          <Text size={16} color={c.text} style={{ fontWeight: '700', flex: 1, textAlign: 'center' }}>
            QQ 音乐登录
          </Text>
          <View style={styles.headerActions}>
            <TouchableOpacity onPress={handleReload} style={[styles.smallBtn, { backgroundColor: c.glass }]}>
              <Text size={12} color={c.text}>
                刷新
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                webViewRef.current?.injectJavaScript(DOC_COOKIE_BRIDGE_JS)
                void extractCookies(currentUrlRef.current || activeUrl, true)
              }}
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
                  style={[
                    styles.tabPill,
                    {
                      backgroundColor: active ? c.accentSoft : c.glass,
                      borderColor: active ? c.accent : c.line,
                    },
                  ]}
                >
                  <Text size={12} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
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
              javaScriptEnabled
              javaScriptCanOpenWindowsAutomatically
              setSupportMultipleWindows={false}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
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
            <View style={[styles.loadingBar, { backgroundColor: c.card, borderColor: c.line }]}>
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
                  <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                    重新加载
                  </Text>
                </TouchableOpacity>
                {mode !== 'web' ? (
                  <TouchableOpacity
                    onPress={() => handleSwitchMode('web')}
                    style={[styles.retryBtn, { backgroundColor: c.glass }]}
                  >
                    <Text size={12} color={c.text}>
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  smallBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 12,
  },
  confirmBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  tabBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tabPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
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
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
  },
})
