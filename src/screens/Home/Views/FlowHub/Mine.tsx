import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View, TouchableOpacity } from 'react-native'
import Text from '@/components/common/Text'
import FlowIcon from '@/components/common/FlowIcon'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'
import { setActiveList } from '@/core/list'
import { openSettingSection } from '@/core/flowNavigation'
import { getListeningStats, initListeningStats, onListeningStats } from '@/core/player/listeningStats'
import { buildListeningArchive } from '@/core/player/listeningArchive'
import ListNameEdit, { type ListNameEditType } from '../Mylist/MyList/ListNameEdit'
import { ActionRows, SectionTitle, styles } from './components'
import useLibrarySnapshot from './useLibrarySnapshot'

export default () => {
  const c = useFlowColors()
  const { lists, counts, error, refresh } = useLibrarySnapshot()
  const createRef = useRef<ListNameEditType>(null)
  const [statsTick, setStatsTick] = useState(0)

  useEffect(() => {
    void initListeningStats().then(() => setStatsTick((t) => t + 1)).catch(() => {})
    return onListeningStats(() => setStatsTick((t) => t + 1))
  }, [])

  const monthStats = useMemo(() => buildListeningArchive(getListeningStats(), 'month'), [statsTick])
  const ownLists = lists.filter((list) => list.id !== 'default' && list.id !== 'love')
  const openList = (id: string) => {
    setActiveList(id)
    setNavActiveId('nav_love')
  }

  return (
    <>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
        {/* 听歌档案互动概览卡 */}
        <TouchableOpacity
          activeOpacity={0.82}
          accessibilityRole="button"
          accessibilityLabel="打开听歌档案"
          onPress={() => setNavActiveId('nav_listening')}
          style={{
            padding: 16,
            borderRadius: 20,
            backgroundColor: c.glass,
            borderColor: c.glassLine,
            borderWidth: 0.5,
            gap: 12,
          }}
        >
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <View
              style={{
                width: 46,
                height: 46,
                borderRadius: 15,
                backgroundColor: c.accentSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SvgIcon name="chart" size={22} color={c.accent} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text size={17} color={c.text} style={styles.bold}>
                我的听歌档案
              </Text>
              <Text size={11} color={c.muted}>
                {counts.love == null
                  ? error
                    ? '暂时无法读取收藏数量'
                    : '正在读取音乐收藏…'
                  : `${counts.love} 首喜欢 · ${ownLists.length} 个自建歌单`}
              </Text>
            </View>
            <View style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: c.accentSoft }}>
              <Text size={11} color={c.accent} style={{ fontWeight: '700' }}>
                分享海报 ›
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[
              { value: `${monthStats.hoursText}h`, label: '本月收听' },
              { value: `${monthStats.activeDays} 天`, label: '活跃天数' },
              { value: `${monthStats.uniqueTracks} 首`, label: '本月听过' },
            ].map((item) => (
              <View
                key={item.label}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  backgroundColor: c.card,
                }}
              >
                <Text size={15} color={c.text} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                  {item.value}
                </Text>
                <Text size={10} color={c.muted} style={{ marginTop: 2 }}>
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
        </TouchableOpacity>

        {error && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => {
              void refresh()
            }}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <Text color={c.accent}>曲库读取失败，点击重试</Text>
          </TouchableOpacity>
        )}

        <View style={{ flexDirection: 'row', paddingVertical: 14 }}>
          {[
            { title: '我喜欢', icon: 'love', press: () => openList('love') },
            { title: '最近播放', icon: 'music_time', press: () => setNavActiveId('nav_play_history') },
            { title: '关注歌手', icon: 'svg:artist', press: () => setNavActiveId('nav_followed_artists') },
            { title: '收藏专辑', icon: 'svg:album-disc', press: () => setNavActiveId('nav_subscribed_albums') },
          ].map((item) => (
            <TouchableOpacity
              key={item.title}
              accessibilityRole="button"
              onPress={item.press}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 62 }}
            >
              <FlowIcon name={item.icon} size={23} color={c.accent} />
              <Text size={11} color={c.text}>
                {item.title}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <SectionTitle title="自建歌单" action="新建歌单" onPress={() => createRef.current?.showCreate(0)} />
        {ownLists.length ? (
          <ActionRows
            items={ownLists.map((list) => ({
              key: list.id,
              title: list.name,
              detail: counts[list.id] == null ? '正在读取…' : `${counts[list.id]} 首歌曲`,
              icon: 'album',
              onPress: () => openList(list.id),
            }))}
          />
        ) : (
          <View style={{ backgroundColor: c.glass, padding: 18, borderRadius: 18, gap: 6 }}>
            <Text size={14} color={c.text} style={styles.bold}>
              还没有自建歌单
            </Text>
            <Text size={12} color={c.muted}>
              为喜欢的音乐，建一个专属收藏；也可以去「B 站音乐」直接导入收藏夹。
            </Text>
          </View>
        )}

        <SectionTitle title="音乐管理" />
        <ActionRows
          items={[
            { title: '全部歌单', detail: '试听列表、收藏与歌单管理', icon: 'album', onPress: () => setNavActiveId('nav_love') },
            { title: '平台收藏歌单', detail: '查看音乐平台中收藏的歌单', icon: 'love-filled', onPress: () => setNavActiveId('nav_my_playlist') },
            { title: '缓存与存储策略', detail: '查看空间占用、设置音频缓存上限与安全清理', icon: 'svg:trash', onPress: () => openSettingSection('other') },
            { title: '设备与云同步', detail: 'Google Drive、WebDAV 与局域网', icon: 'share', onPress: () => openSettingSection('sync') },
            { title: '备份与恢复', detail: '导出歌单，导入已有数据', icon: 'sd-card', onPress: () => openSettingSection('backup') },
            { title: '设置', detail: '外观、播放、歌词与存储', icon: 'setting', onPress: () => openSettingSection() },
          ]}
        />
      </ScrollView>
      <ListNameEdit ref={createRef} />
    </>
  )
}
