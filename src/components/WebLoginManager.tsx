import { useEffect, useRef, useState } from 'react'
import WebLoginModal, { type WebLoginModalType } from './WebLoginModal'
import QQLoginModal, { type QQLoginModalType } from './QQLoginModal'
import { updateSetting } from '@/core/common'

export default () => {
  const wyModalRef = useRef<WebLoginModalType>(null)
  const qqModalRef = useRef<QQLoginModalType>(null)
  const [wyVisible, setWyVisible] = useState(false)
  const [qqVisible, setQqVisible] = useState(false)

  useEffect(() => {
    const handleShowWy = () => {
      if (wyVisible) {
        wyModalRef.current?.show()
      } else {
        setWyVisible(true)
        requestAnimationFrame(() => {
          wyModalRef.current?.show()
        })
      }
    }

    const handleShowQQ = () => {
      if (qqVisible) {
        qqModalRef.current?.show()
      } else {
        setQqVisible(true)
        requestAnimationFrame(() => {
          qqModalRef.current?.show()
        })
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
  }, [wyVisible, qqVisible])

  return (
    <>
      {wyVisible ? <WebLoginModal ref={wyModalRef} /> : null}
      {qqVisible ? <QQLoginModal ref={qqModalRef} /> : null}
    </>
  )
}
