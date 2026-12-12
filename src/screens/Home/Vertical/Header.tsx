import { useEffect } from 'react'
import { View, TouchableOpacity, StyleSheet, StatusBar as RNStatusBar } from 'react-native'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import commonState from '@/store/common/state'
import { COMPONENT_IDS } from '@/config/constant'
import { getStatusBarStyle, setScreenStatusBarStyle } from '@/navigation/utils'
import { useI18n } from '@/lang'
import { Icon } from '@/components/common/Icon'
import FlowIcon from '@/components/common/FlowIcon'
import Text from '@/components/common/Text'
import StatusBar from '@/components/common/StatusBar'
import { setNavActiveId } from '@/core/common'
import { openDiscoverySearch, openSettingSection } from '@/core/flowNavigation'
import { getBackTarget } from '@/core/navOrigin'
import { useFlowColors } from '@/theme/flow'
import { primaryTab } from '@/config/flowUi'

const titleOverrides: Record<string, string> = {
  nav_roam: '漫游',
  nav_online: '乐库',
  nav_local: '本地与下载',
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

  useEffect(() => {
    if (id === 'nav_mine') return
    const homeId = commonState.componentIds.find((item) => item.name === COMPONENT_IDS.home)?.id
    setScreenStatusBarStyle(homeId, id === 'nav_roam' ? 'light' : getStatusBarStyle(c.dark))
  }, [id, c.dark])

  if (id === 'nav_mine' || id === 'nav_roam') {
    return <RNStatusBar backgroundColor="rgba(0,0,0,0)" barStyle="light-content" translucent={true} />
  }
  return <View style={{ paddingTop: top }}>
    <StatusBar />
    <View style={styles.header}>
      {id === 'nav_home' ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="搜索歌曲、歌手、专辑" onPress={openDiscoverySearch} style={[styles.search, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="search-2" rawSize={19} color={c.muted} /><Text size={14} color={c.muted}>搜索歌曲、歌手、专辑</Text>
      </TouchableOpacity> : <>
        {secondary && <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回" style={styles.button} onPress={() => setNavActiveId(getBackTarget(id))}><Icon name="chevron-left" rawSize={23} color={c.text} /></TouchableOpacity>}
        <View style={{ flex: 1 }}>
          <Text size={secondary ? 21 : 25} color={c.text} style={{ fontWeight: '700' }} numberOfLines={1}>{title}</Text>
        </View>
      </>}
      {id === 'nav_home' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="听歌识曲" onPress={() => setNavActiveId('nav_song_recognizer')} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <FlowIcon name="svg:mic-wave" size={20} color={c.accent} />
      </TouchableOpacity>}
      {id === 'nav_online' && <TouchableOpacity accessibilityRole="button" accessibilityLabel="音源与账号设置" onPress={() => openSettingSection('services')} style={[styles.iconPill, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="slider" rawSize={19} color={c.text} />
      </TouchableOpacity>}
    </View>
  </View>
}
const styles = StyleSheet.create({
  header: { minHeight: 58, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 10 },
  search: { flex: 1, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 9 },
  button: { minWidth: 42, minHeight: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  iconPill: { width: 42, height: 42, borderRadius: 21, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
})
