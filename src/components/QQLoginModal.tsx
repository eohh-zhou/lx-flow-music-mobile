import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Modal, { type ModalType } from '@/components/common/Modal'
import WebView, { type WebViewNavigation } from 'react-native-webview'
import CookieManager from '@react-native-cookies/cookies'
import { useFlowColors } from '@/theme/flow'
import { useStatusbarHeight } from '@/store/common/hook'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { toast } from '@/utils/tools'

const QQ_LOGIN_URL = 'https://y.qq.com/n/ryqq/profile'

export interface QQLoginModalType {
  show: () => void
}

const hasQQAuthCookie = (cookie: string): boolean => {
  const hasKey = /(?:^|;\s*)(?:qm_keyst|qqmusic_key)=[^;\s]+/i.test(cookie)
  const hasUin = /(?:^|;\s*)(?:uin|wxuin|p_uin|euin)=[^;\s]+/i.test(cookie)
  return hasKey && hasUin
}

export default forwardRef<QQLoginModalType, {}>((_props, ref) => {
  const modalRef = useRef<ModalType>(null)
  const webViewRef = useRef<WebView>(null)
  const loggedInRef = useRef(false)
  const c = useFlowColors()
  const statusBarHeight = useStatusbarHeight()

  useImperativeHandle(ref, () => ({
    show() {
      loggedInRef.current = false
      modalRef.current?.setVisible(true)
    },
  }))

  const handleClose = useCallback(() => {
    modalRef.current?.setVisible(false)
  }, [])

  const extractCookies = useCallback(
    async (url: string, notifyIfMissing = false) => {
      if (loggedInRef.current) return
      try {
        const [yCookies, rootCookies] = await Promise.all([
          CookieManager.get(url || 'https://y.qq.com', true).catch(() => ({})),
          CookieManager.get('https://qq.com', true).catch(() => ({})),
        ])
        const merged: Record<string, string> = {}
        for (const src of [rootCookies, yCookies]) {
          for (const item of Object.values((src || {}) as Record<string, { name?: string; value?: string }>)) {
            if (item?.name && item?.value != null) merged[item.name] = String(item.value)
          }
        }
        const cookieString = Object.entries(merged)
          .map(([k, v]) => `${k}=${v}`)
          .join('; ')
        if (hasQQAuthCookie(cookieString)) {
          loggedInRef.current = true
          global.app_event['tx-cookie-set'](cookieString)
          toast('QQ 音乐登录成功，已自动保存 Cookie！')
          handleClose()
          return
        }
        if (notifyIfMissing) {
          toast('尚未检测到 QQ 音乐登录态，请在页面完成登录后重试')
        }
      } catch {
        if (notifyIfMissing) toast('获取 Cookie 失败，请重试')
      }
    },
    [handleClose]
  )

  const handleNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      if (navState.url.includes('y.qq.com')) {
        void extractCookies(navState.url, false)
      }
    },
    [extractCookies]
  )

  return (
    <Modal ref={modalRef} statusBarPadding={false} bgHide={false}>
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
          <TouchableOpacity onPress={handleClose} style={styles.backBtn}>
            <Icon name="chevron-left" size={22} color={c.text} />
          </TouchableOpacity>
          <Text size={16} color={c.text} style={{ fontWeight: '700' }}>
            QQ 音乐网页登录
          </Text>
          <TouchableOpacity
            onPress={() => {
              void extractCookies(QQ_LOGIN_URL, true)
            }}
            style={[styles.confirmBtn, { backgroundColor: c.accentSoft }]}
          >
            <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
              已完成登录
            </Text>
          </TouchableOpacity>
        </View>
        <WebView
          ref={webViewRef}
          source={{ uri: QQ_LOGIN_URL }}
          onNavigationStateChange={handleNavigationStateChange}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          userAgent="Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
        />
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
  backBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
})
