import { useEffect, useState } from 'react'
import { Alert, Linking, NativeModules, Switch, TextInput, View } from 'react-native'
import Text from '@/components/common/Text'
import Button from '../../components/Button'
import SubTitle from '../../components/SubTitle'
import { useTheme } from '@/store/theme/hook'
import { cancelCloudConnect, cloudAction, cloudStatus, initCloud, subscribeCloud } from '@/core/cloudSync'

const errors: Record<string, string> = {
  auth_required: '请连接 Google 账号或重新授权。', play_services_required: '此设备需要可用的 Google Play 服务。',
  authorization_failed: '授权失败，请核对 Google Cloud 项目的 Android 包名、签名 SHA-1 和测试用户。',
  authorization_cancelled: '已取消授权。', authorization_timeout: '授权超时，请重试。',
  other_sync_enabled: '请先关闭局域网同步及 WebDAV 歌单同步，再使用 Google Drive。',
  account_changed: 'Google 账号已变化，请重新连接。', local_changed: '同步期间歌单有新修改，已保留，请重新同步。',
  conflict_changed: '版本已变化，请重新查看后选择。', incomplete_history: '云端历史不完整，已停止同步并保留本机数据。',
  invalid_data: '云端数据校验失败，已保留本机数据。', invalid_name: '设备名称不能为空，最长为 60 个 UTF-8 字节。',
  timeout: '连接超时，稍后重试。', http_403: '访问被拒绝，请检查 Drive API、授权范围和网络。',
  http_429: 'Google 请求过于频繁，请稍后重试。', unsupported_protocol: '此云端协议版本不受支持，请更新软件。',
  retry_sync: '请先点击立即同步，完成上次未确认的上传。', resolve_first: '请先处理当前同步冲突。',
}
export default function GoogleDrive() {
  const [status, setStatus] = useState(cloudStatus)
  const [name, setName] = useState(status.deviceName)
  const [showSetup, setShowSetup] = useState(false)
  const theme = useTheme()
  useEffect(() => {
    const unsubscribe = subscribeCloud(() => setStatus(cloudStatus()))
    void initCloud().then(() => setStatus(cloudStatus())).catch(() => {})
    return unsubscribe
  }, [])
  useEffect(() => { setName(status.deviceName) }, [status.deviceName])
  const run = (action: Parameters<typeof cloudAction>[0], value?: any) => { void cloudAction(action, value).catch(() => {}) }
  const confirm = (title: string, message: string, action: () => void) => Alert.alert(title, message, [{ text: '取消', style: 'cancel' }, { text: '确认', onPress: action }])
  const stats = (item: { lists: number; tracks: number; dislikes: number }) => `${item.lists} 个歌单 · ${item.tracks} 首歌曲 · ${item.dislikes} 条不喜欢规则`
  return <SubTitle title="Google Drive">
    <View style={{ paddingVertical: 12, gap: 12 }}>
      <Text>同步电脑与手机的歌单、收藏和不喜欢记录。</Text>
      <Text>{status.connected ? status.account : '尚未连接'}</Text>
      <Text>{status.busy ? '正在处理…' : status.conflict ? '两端内容不同，请选择要保留的版本' : status.lastSync ? `最近同步：${new Date(status.lastSync).toLocaleString()}` : '尚未同步'}</Text>
      {!!status.error && <Text color={theme['c-primary']}>{errors[status.error] || '同步未完成，请检查网络后重试。本机数据已保留。'}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button disabled={status.busy} onPress={() => run('connect')}>{status.connected ? '重新连接' : '连接 Google Drive'}</Button>
        {status.phase === 'authorizing' && <Button onPress={() => { void cancelCloudConnect() }}>取消授权</Button>}
        {status.connected && <>
          <Button disabled={status.busy} onPress={() => run('sync')}>立即同步</Button>
          <Button disabled={status.busy} onPress={() => run('history')}>历史版本</Button>
          <Button disabled={status.busy} onPress={() => confirm('断开 Google Drive', '保留本机歌单和云端历史，关闭自动同步。', () => run('disconnect'))}>断开连接</Button>
        </>}
      </View>
      <TextInput accessibilityLabel="同步设备名称" value={name} editable={!status.busy} onChangeText={setName} onBlur={() => { if (name !== status.deviceName) run('configure', { auto: status.auto, deviceName: name }) }} style={{ color: theme['c-font'], backgroundColor: theme['c-primary-input-background'], borderRadius: 10, padding: 12 }} placeholder="设备名称" placeholderTextColor={theme['c-font-label']} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text>自动同步（应用打开时）</Text>
        <Switch accessibilityLabel="自动同步" value={status.auto} disabled={!status.connected || status.busy} onValueChange={auto => run('configure', { auto, deviceName: name })} />
      </View>
      {status.conflict && <View style={{ gap: 10, padding: 12, borderWidth: 1, borderColor: theme['c-primary'], borderRadius: 12 }}>
        <Text>本机：{stats(status.conflict.local)}</Text>
        <Button disabled={status.busy} onPress={() => confirm('使用本机版本', '将本机内容发布为新版本；原有云端版本仍保留。', () => run('resolve', { token: status.conflict!.token, choice: 'local' }))}>使用本机版本</Button>
        {status.conflict.remote.map(item => <View key={item.id} style={{ gap: 6 }}>
          <Text>{item.deviceName} · {new Date(item.createdAt).toLocaleString()}</Text><Text>{stats(item)}</Text>
          <Button disabled={status.busy} onPress={() => confirm('使用此云端版本', '替换本机在线歌单、收藏和不喜欢规则。会先保存本地备份，并保留本地音频和临时播放列表。', () => run('resolve', { token: status.conflict!.token, choice: item.id }))}>使用此版本</Button>
        </View>)}
      </View>}
      {status.history.map(item => <View key={item.id} style={{ gap: 4, paddingVertical: 8 }}>
        <Text>{item.deviceName} · {new Date(item.createdAt).toLocaleString()}{item.head ? ' · 当前版本' : ''}</Text><Text>{stats(item)}</Text>
        <Button disabled={status.busy || !!status.conflict} onPress={() => confirm('恢复历史版本', '替换前会备份本机数据，恢复后创建一个新的云端版本。', () => run('restore', item.id))}>恢复此版本</Button>
      </View>)}
      <Button onPress={() => setShowSetup(!showSetup)}>首次连接说明</Button>
      {showSetup && <View style={{ gap: 8 }}>
        <Text>在电脑端使用的同一个 Google Cloud 项目内启用 Drive API，并创建 Android OAuth 客户端。填入以下包名与签名，使用同一个 Google 账号连接。</Text>
        <Text selectable>包名：{NativeModules.FlowDrive?.packageName}</Text>
        <Text selectable>SHA-1：{NativeModules.FlowDrive?.certificateSHA1}</Text>
        <Text>权限仅用于本应用的隐藏数据目录。音频文件、登录信息和播放链接不会上传。</Text>
        <Button onPress={() => { void Linking.openURL('https://console.cloud.google.com/apis/credentials') }}>打开 Google Cloud</Button>
      </View>}
    </View>
  </SubTitle>
}
