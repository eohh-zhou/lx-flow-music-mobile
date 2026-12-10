import { memo, useMemo } from 'react'
import { View } from 'react-native'
import InputItem, { type InputItemProps } from '../../components/InputItem'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { createStyle, toast } from '@/utils/tools'
import Button from '../../components/Button'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
import { clearWebViewCookiesForUrls } from '@/utils/nativeModules/utils'
import { hasWyAuthCookie, WY_COOKIE_CLEAR_URLS } from '@/utils/wyLogin'

export default memo(() => {
  const c = useFlowColors()
  const cookie = useSettingValue('common.wy_cookie')
  const serpApiKey = useSettingValue('common.wy_serpapi_key')
  const trimmedCookie = cookie ? cookie.trim() : ''
  const isLoggedIn = Boolean(trimmedCookie.length > 10)
  const loginStatusText = useMemo(() => {
    if (!isLoggedIn) return '未登录'
    return hasWyAuthCookie(trimmedCookie) ? '已连接' : '已填写（缺 MUSIC_U）'
  }, [isLoggedIn, trimmedCookie])

  const handleChanged: InputItemProps['onChanged'] = (text, callback) => {
    const cleaned = text.trim()
    callback(cleaned)
    updateSetting({ 'common.wy_cookie': cleaned })
  }

  const handleSerpApiKeyChanged: InputItemProps['onChanged'] = (text, callback) => {
    const cleaned = text.trim()
    callback(cleaned)
    updateSetting({ 'common.wy_serpapi_key': cleaned })
  }

  const handleShowLoginModal = () => {
    global.app_event.showWebLogin()
  }

  const handleLogout = () => {
    updateSetting({ 'common.wy_cookie': '' })
    void clearWebViewCookiesForUrls(WY_COOKIE_CLEAR_URLS).catch(() => false)
    toast('已清除网易云登录状态')
  }

  return (
    <View style={styles.content}>
      <View style={styles.statusRow}>
        <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
          网易云音乐账号
        </Text>
        <View style={[styles.statusBadge, { backgroundColor: isLoggedIn ? c.accentSoft : c.glass }]}>
          <Text size={11} color={isLoggedIn ? c.accent : c.muted} style={{ fontWeight: '600' }}>
            {loginStatusText}
          </Text>
        </View>
      </View>
      <InputItem
        value={cookie}
        label="网易云 Cookie"
        saveOnChange
        onChanged={handleChanged}
        placeholder="可点击下方网页登录自动获取，或手动粘贴 Cookie"
      />
      <InputItem
        value={serpApiKey}
        label="SerpApi API Key"
        saveOnChange
        onChanged={handleSerpApiKeyChanged}
        placeholder="用于网易云搜索补充 Google 搜索结果"
      />
      <View style={styles.btnContainer}>
        <Button onPress={handleShowLoginModal}>{isLoggedIn ? '重新网页登录' : '网页登录'}</Button>
        {isLoggedIn ? <Button onPress={handleLogout}>退出账号</Button> : null}
      </View>
    </View>
  )
})

const styles = createStyle({
  content: {
    marginTop: 6,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 4,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  btnContainer: {
    marginBottom: 8,
    paddingLeft: 20,
    flexDirection: 'row',
    gap: 8,
  },
})
