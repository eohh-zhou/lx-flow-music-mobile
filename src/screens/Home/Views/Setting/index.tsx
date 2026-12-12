import { useCallback, useState } from 'react'
import { View, ScrollView, TextInput, TouchableOpacity, Keyboard, StyleSheet } from 'react-native'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { SETTING_SCREENS, type SettingScreenIds } from './Main'
import SearchContent from './Vertical/Main'
import searchIndex from './searchIndex.json'
import commonState from '@/store/common/state'
import { setNavActiveId } from '@/core/common'
import { consumeSettingEntry } from '@/core/flowNavigation'
import { getBackTarget } from '@/core/navOrigin'
export type { SettingScreenIds } from './Main'

const groups: Array<{ title: string; ids: SettingScreenIds[] }> = [
  { title: '聆听体验', ids: ['basic', 'player', 'lyric_desktop', 'list'] },
  { title: '音乐与数据', ids: ['services', 'download', 'sync', 'backup', 'other'] },
  { title: '关于', ids: ['version', 'about'] },
]
const categories: Record<SettingScreenIds, { title: string; detail: string; icon: string }> = {
  basic: { title: '外观与常规', detail: '主题、字体、语言与界面操作', icon: 'slider' },
  services: { title: '音源与账号', detail: '自定义音源、来源名称与平台登录', icon: 'album' },
  player: { title: '播放与音质', detail: '播放方式、悬浮播放条与音质', icon: 'play-outline' },
  lyric_desktop: { title: '桌面歌词', detail: '在其他应用上显示歌词', icon: 'lyric-on' },
  list: { title: '列表与操作', detail: '歌曲信息、点击行为与排序', icon: 'album' },
  download: { title: '下载设置', detail: '保存目录、命名与下载音质', icon: 'download-2' },
  sync: { title: '设备与云同步', detail: 'Google Drive、WebDAV 与局域网', icon: 'share' },
  backup: { title: '备份与恢复', detail: '导出歌单、导入已有数据', icon: 'sd-card' },
  other: { title: '存储与其他', detail: '缓存管理与不喜欢的歌曲', icon: 'eraser' },
  version: { title: '软件更新', detail: '查看版本与更新信息', icon: 'available_updates' },
  about: { title: '关于拾音音乐', detail: '应用信息、开源项目与许可', icon: 'help' },
}
export default () => {
  const c = useFlowColors()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<SettingScreenIds | null>(consumeSettingEntry)
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matched = SETTING_SCREENS.filter(id => terms.every(term => `${categories[id].title} ${categories[id].detail} ${searchIndex[id]}`.toLowerCase().includes(term)))
  const back = useCallback(() => {
    if (commonState.componentIds.length !== 1 || commonState.navActiveId !== 'nav_setting') return false
    if (selected) setSelected(null)
    else if (query) setQuery('')
    else setNavActiveId(getBackTarget('nav_setting'))
    return true
  }, [selected, query])
  useBackHandler(back)
  return <View style={{ flex: 1 }}>
    {selected ? <>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回设置分类" onPress={() => setSelected(null)} style={styles.back}>
        <Icon name="chevron-left" color={c.accent} rawSize={21} /><Text color={c.accent}>{query ? '返回搜索结果' : '全部设置'}</Text>
      </TouchableOpacity>
      <SearchContent key={selected} ids={[selected]} />
    </> : <>
      <View style={[styles.search, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <Icon name="search-2" color={c.muted} rawSize={20} />
        <TextInput accessibilityLabel="搜索设置" placeholder="搜索设置，如歌词、主题、同步" placeholderTextColor={c.muted} value={query} onChangeText={setQuery} autoCapitalize="none" returnKeyType="search" style={{ flex: 1, color: c.text, fontSize: 14, paddingVertical: 12, minHeight: 48 }} />
        {!!query && <TouchableOpacity accessibilityRole="button" accessibilityLabel="清空设置搜索" onPress={() => setQuery('')} style={styles.clear}><Icon name="close" color={c.muted} rawSize={17} /></TouchableOpacity>}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <Text size={12} color={c.muted} style={{ marginBottom: terms.length ? 12 : 0 }}>{terms.length ? `找到 ${matched.length} 个相关分类` : null}</Text>
        {groups.map(group => {
          const ids = group.ids.filter(id => matched.includes(id))
          if (!ids.length) return null
          return <View key={group.title} style={{ marginBottom: 22 }}>
            <Text size={12} color={c.muted} style={{ marginBottom: 9, marginLeft: 4, fontWeight: '600' }}>{group.title}</Text>
            <View style={{ backgroundColor: c.glass, borderRadius: 22, paddingHorizontal: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: c.glassLine }}>
              {ids.map((id, index) => <TouchableOpacity accessibilityRole="button" key={id} onPress={() => { Keyboard.dismiss(); setSelected(id) }} style={[styles.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
                <View style={[styles.icon, { backgroundColor: c.tint }]}><Icon name={categories[id].icon} rawSize={19} color={c.accent} /></View>
                <View style={{ flex: 1 }}><Text size={15} color={c.text} style={{ fontWeight: '600' }}>{categories[id].title}</Text><Text size={11} color={c.muted} style={{ marginTop: 5 }}>{categories[id].detail}</Text></View>
                <Icon name="chevron-right" color={c.muted} />
              </TouchableOpacity>)}
            </View>
          </View>
        })}
        {!matched.length && <View style={styles.empty}><Icon name="search-2" color={c.muted} rawSize={38} /><Text size={17} color={c.text}>没有找到相关设置</Text><Text color={c.muted}>试试“歌词”“主题”或“同步”</Text></View>}
      </ScrollView>
    </>}
  </View>
}
const styles = StyleSheet.create({
  search: { marginHorizontal: 22, marginBottom: 16, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 15, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 10 },
  clear: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  content: { paddingHorizontal: 22, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, minHeight: 76 },
  icon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  back: { minHeight: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  empty: { paddingVertical: 50, alignItems: 'center', gap: 14 },
})
