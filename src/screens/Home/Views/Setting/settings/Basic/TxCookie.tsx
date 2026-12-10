import { memo, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import InputItem, { type InputItemProps } from '../../components/InputItem'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { toast } from '@/utils/tools'
import Button from '../../components/Button'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
import { clearWebViewCookiesForUrls } from '@/utils/nativeModules/utils'
import { getQQLoginSummary, hasQQAuthCookie, QQ_COOKIE_CLEAR_URLS } from '@/utils/qqLogin'

export default memo(() => {
  const c = useFlowColors()
  const cookie = useSettingValue('common.tx_cookie')
  const trimmedCookie = cookie ? cookie.trim() : ''
  const isLoggedIn = Boolean(trimmedCookie.length > 10)
  const loginStatusText = useMemo(() => {
    if (!isLoggedIn) return '未登录'
    if (!hasQQAuthCookie(trimmedCookie)) return '已填写（未校验）'
    const summary = getQQLoginSummary(trimmedCookie)
    if (summary.loginType === 'wechat') return '微信已连接'
    if (summary.loginType === 'qq') return 'QQ 已连接'
    return '已连接'
  }, [isLoggedIn, trimmedCookie])

  const handleChanged: InputItemProps['onChanged'] = (text, callback) => {
    const cleaned = text.trim()
    callback(cleaned)
    updateSetting({ 'common.tx_cookie': cleaned })
  }

  const handleShowLogin = () => {
    global.app_event.showQQLogin()
  }

  const handleLogout = () => {
    updateSetting({ 'common.tx_cookie': '' })
    void clearWebViewCookiesForUrls(QQ_COOKIE_CLEAR_URLS).catch(() => false)
    toast('已清除 QQ 音乐登录状态')
  }

  return (
    <View style={styles.content}>
      <View style={styles.statusRow}>
        <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
          QQ 音乐账号
        </Text>
        <View
          style={[
            styles.statusBadge,
            { backgroundColor: isLoggedIn ? c.accentSoft : c.glass },
          ]}
        >
          <Text size={11} color={isLoggedIn ? c.accent : c.muted} style={{ fontWeight: '600' }}>
            {loginStatusText}
          </Text>
        </View>
      </View>
      <InputItem
        value={cookie}
        label="QQ 音乐 Cookie"
        saveOnChange
        onChanged={handleChanged}
        placeholder="可点击下方按钮一键登录，或手动粘贴 Cookie"
      />
      <View style={styles.btnContainer}>
        <Button onPress={handleShowLogin}>{isLoggedIn ? '重新登录' : 'QQ / 微信登录'}</Button>
        {isLoggedIn ? <Button onPress={handleLogout}>退出账号</Button> : null}
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  content: {
    marginTop: 8,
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
