import { memo, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import InputItem, { type InputItemProps } from '../../components/InputItem'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { toast } from '@/utils/tools'
import Button from '../../components/Button'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'

export default memo(() => {
  const c = useFlowColors()
  const cookie = useSettingValue('common.tx_cookie')
  const isLoggedIn = Boolean(cookie && cookie.trim().length > 10)

  const handleChanged: InputItemProps['onChanged'] = (text, callback) => {
    callback(text)
    updateSetting({ 'common.tx_cookie': text.trim() })
  }

  const handleShowLogin = () => {
    global.app_event.showQQLogin()
  }

  const handleLogout = () => {
    updateSetting({ 'common.tx_cookie': '' })
    toast('已清除 QQ 音乐登录状态')
  }

  useEffect(() => {
    const onSet = (val: string) => {
      updateSetting({ 'common.tx_cookie': val })
    }
    global.app_event.on('tx-cookie-set', onSet)
    return () => {
      global.app_event.off('tx-cookie-set', onSet)
    }
  }, [])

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
            {isLoggedIn ? '已连接' : '未登录'}
          </Text>
        </View>
      </View>
      <InputItem
        value={cookie}
        label="QQ 音乐 Cookie"
        onChanged={handleChanged}
        placeholder="可点击下方按钮网页一键登录，或手动粘贴 Cookie"
      />
      <View style={styles.btnContainer}>
        <Button onPress={handleShowLogin}>{isLoggedIn ? '重新网页登录' : 'QQ 音乐网页登录'}</Button>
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
