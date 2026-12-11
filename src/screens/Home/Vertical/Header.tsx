import { View, TouchableOpacity, StyleSheet } from 'react-native'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useI18n } from '@/lang'
import { Icon } from '@/components/common/Icon'
import FlowIcon from '@/components/common/FlowIcon'
import Text from '@/components/common/Text'
import StatusBar from '@/components/common/StatusBar'
import { setNavActiveId } from '@/core/common'
import { openDiscoverySearch, openSettingSection } from '@/core/flowNavigation'
import { useFlowColors } from '@/theme/flow'
import { primaryTab } from '@/config/flowUi'

const subtitles: Record<string, string> = {
  nav_local: '设备里的好音乐，随时听',
  nav_online: '探索歌单、榜单与多平台曲库',
  nav_mine: '收藏、歌单与听歌足迹',
}

const titleOverrides: Record<string, string> = {
  nav_love: '我的歌单',
  nav_play_history: '最近播放',
  nav_recommendations: '为你推荐',
  nav_song_recognizer: '听歌识曲',
  nav_listening: '听歌档案',
  nav_bilibili: 'B站音乐',
}

export default () => {
  const id = useNavActiveId()
  const top = useStatusbarHeight()
  const c = useFlowColors()
  const t = useI18n()
  const secondary = primaryTab(id) !== id
  const title = titleOverrides[id] ?? t(id as any)
  return <View style={{ paddingTop: top }}>
    <StatusBar />
    <View style={styles.header}>
      {id === 'nav_home' ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="搜索歌曲、歌手、专辑" onPress={openDiscoverySearch} style={[styles.search, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="search-2" rawSize={19} color={c.muted} /><Text size={14} color={c.muted}>搜索歌曲、歌手、专辑</Text>
      </TouchableOpacity> : <>
        {secondary && <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回" style={styles.button} onPress={() => setNavActiveId(primaryTab(id))}><Icon name="chevron-left" rawSize={23} color={c.text} /></TouchableOpacity>}
        <View style={{ flex: 1, gap: 4 }}>
          <Text size={secondary ? 21 : 25} color={c.text} style={{ fontWeight: '700' }} numberOfLines={1}>{title}</Text>
          {!secondary && !!subtitles[id] && <Text size={11} color={c.muted}>{subtitles[id]}</Text>}
        </View>
      </>}
      {id === 'nav_home' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="听歌识曲" onPress={() => setNavActiveId('nav_song_recognizer')} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <FlowIcon name="svg:mic-wave" size={20} color={c.accent} />
      </TouchableOpacity>}
      {id === 'nav_home' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="听歌档案" onPress={() => setNavActiveId('nav_listening')} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <FlowIcon name="svg:chart" size={20} color={c.accent} />
      </TouchableOpacity>}
      {id === 'nav_mine' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="设置" onPress={() => openSettingSection()} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="setting" rawSize={20} color={c.text} />
      </TouchableOpacity>}
      {id === 'nav_online' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="音源与账号设置" onPress={() => openSettingSection('services')} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="slider" rawSize={19} color={c.text} />
      </TouchableOpacity>}
    </View>
  </View>
}
const styles = StyleSheet.create({
  header: { minHeight: 68, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  search: { flex: 1, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 9 },
  button: { minWidth: 42, minHeight: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  iconPill: { width: 42, height: 42, borderRadius: 21, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
})
