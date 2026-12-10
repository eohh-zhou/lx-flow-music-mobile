import { TouchableOpacity, View, StyleSheet } from 'react-native'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { setNavActiveId } from '@/core/common'
import { useFlowColors } from '@/theme/flow'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'

export default () => {
  const c = useFlowColors()
  const items = [
    { title: '最近听过', icon: 'music_time', press: () => setNavActiveId('nav_play_history') },
    { title: '下载管理', icon: 'download-2', press: () => navigations.pushDownloadManagerScreen(commonState.componentIds[0].id) },
    { title: '我的歌单', icon: 'album', press: () => global.app_event.changeLoveListVisible(true) },
    { title: '关注歌手', icon: 'love', press: () => setNavActiveId('nav_followed_artists') },
  ]
  return <View style={styles.grid}>
    {items.map(item => <TouchableOpacity key={item.title} accessibilityRole="button" onPress={item.press} style={[styles.item, { backgroundColor: c.glass, borderColor: c.glassLine }]}><View style={[styles.icon, { backgroundColor: c.tint }]}><Icon name={item.icon} rawSize={20} color={c.accent} /></View><Text size={13} color={c.text} style={{ fontWeight: '600', flexShrink: 1 }}>{item.title}</Text></TouchableOpacity>)}
  </View>
}
const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginHorizontal: 22, marginTop: 4, marginBottom: 18 },
  item: { width: '48%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 12, minHeight: 62 },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
})
