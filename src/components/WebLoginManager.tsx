import { useEffect, useRef, useState } from 'react'
import WebLoginModal, { type WebLoginModalType } from './WebLoginModal'
import QQLoginModal, { type QQLoginModalType } from './QQLoginModal'
import { updateSetting } from '@/core/common'

export default () => {
  const wyModalRef = useRef<WebLoginModalType>(null)
  const qqModalRef = useRef<QQLoginModalType>(null)
  const pendingShowWyRef = useRef(false)
  const pendingShowQQRef = useRef(false)
  const [wyVisible, setWyVisible] = useState(false)
  const [qqVisible, setQqVisible] = useState(false)

  useEffect(() => {
    if (wyVisible && pendingShowWyRef.current) {
      pendingShowWyRef.current = false
      wyModalRef.current?.show()
    }
  }, [wyVisible])

  useEffect(() => {
    if (qqVisible && pendingShowQQRef.current) {
      pendingShowQQRef.current = false
      qqModalRef.current?.show()
    }
  }, [qqVisible])

  useEffect(() => {
    const handleShowWy = () => {
      if (wyModalRef.current) {
        wyModalRef.current.show()
      } else {
        pendingShowWyRef.current = true
        setWyVisible(true)
      }
    }

    const handleShowQQ = () => {
      if (qqModalRef.current) {
        qqModalRef.current.show()
      } else {
        pendingShowQQRef.current = true
        setQqVisible(true)
      }
    }

    // 兜底监听：即使用户未停留在设置页，直接从发现/每日推荐登录也能持久化 Cookie
    const handleTxCookieSet = (cookie: string) => {
      updateSetting({ 'common.tx_cookie': cookie })
    }
    const handleWyCookieSet = (cookie: string) => {
      updateSetting({ 'common.wy_cookie': cookie })
    }

    global.app_event.on('showWebLogin', handleShowWy)
    global.app_event.on('showQQLogin', handleShowQQ)
    global.app_event.on('tx-cookie-set', handleTxCookieSet)
    global.app_event.on('wy-cookie-set', handleWyCookieSet)
    return () => {
      global.app_event.off('showWebLogin', handleShowWy)
      global.app_event.off('showQQLogin', handleShowQQ)
      global.app_event.off('tx-cookie-set', handleTxCookieSet)
      global.app_event.off('wy-cookie-set', handleWyCookieSet)
    }
  }, [])

  return (
    <>
      {wyVisible ? <WebLoginModal ref={wyModalRef} /> : null}
      {qqVisible ? <QQLoginModal ref={qqModalRef} /> : null}
    </>
  )
}
