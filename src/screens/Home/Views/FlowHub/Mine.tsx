import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View, TouchableOpacity } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import FlowIcon from '@/components/common/FlowIcon'
import { Icon } from '@/components/common/Icon'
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

type LocalGroupTab = 'all' | 'own'

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

export default () => {
  const c = useFlowColors()
  const { lists, counts, covers, error, refresh } = useLibrarySnapshot()
  const createRef = useRef<ListNameEditType>(null)
  const scrollRef = useRef<ScrollView>(null)
  const [statsTick, setStatsTick] = useState(0)
  const [playlistsExpanded, setPlaylistsExpanded] = useState(false)
  const [localGroupTab, setLocalGroupTab] = useState<LocalGroupTab>('all')
  const playlistSectionY = useRef(0)

  useEffect(() => {
    void initListeningStats().then(() => setStatsTick((t) => t + 1)).catch(() => {})
    return onListeningStats(() => setStatsTick((t) => t + 1))
  }, [])

  const monthStats = useMemo(() => buildListeningArchive(getListeningStats(), 'month'), [statsTick])
  const ownLists = useMemo(
    () => lists.filter((list) => list.id !== 'default' && list.id !== 'love'),
    [lists]
  )
  const orderedLocalLists = useMemo(() => {
    const loveList = lists.find((list) => list.id === 'love')
    const defaultList = lists.find((list) => list.id === 'default')
    return [
      ...(loveList ? [loveList] : []),
      ...ownLists,
      ...(defaultList ? [defaultList] : []),
    ]
  }, [lists, ownLists])

  const visibleLocalLists = localGroupTab === 'own' ? ownLists : orderedLocalLists
  const headerCover = useMemo(() => {
    for (const item of orderedLocalLists) {
      if (covers[item.id]) return covers[item.id]
    }
    return ''
  }, [orderedLocalLists, covers])

  const openList = (id: string) => {
    setActiveList(id)
    setNavActiveId('nav_love')
  }

  const expandLocalPlaylists = () => {
    setLocalGroupTab('all')
    setPlaylistsExpanded(true)
    scrollRef.current?.scrollTo({ y: Math.max(playlistSectionY.current - 12, 0), animated: true })
  }

  return (
    <>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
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

        <View
          onLayout={(event) => {
            playlistSectionY.current = event.nativeEvent.layout.y
          }}
        >
          <SectionTitle title="我的歌单" action="新建歌单" onPress={() => createRef.current?.showCreate(0)} />
          <View style={[mineStyles.accordionCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            <TouchableOpacity
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityState={{ expanded: playlistsExpanded }}
              onPress={() => setPlaylistsExpanded((prev) => !prev)}
              style={mineStyles.accordionHeader}
            >
              {headerCover ? (
                <Image url={headerCover} style={mineStyles.headerCover} />
              ) : (
                <View style={[mineStyles.headerIconWrap, { backgroundColor: c.tint }]}>
                  <FlowIcon name="album" size={20} color={c.accent} />
                </View>
              )}
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text size={15} color={c.text} style={{ fontWeight: '700' }} numberOfLines={1}>
                  本地歌单列表
                </Text>
                <Text size={11} color={c.muted} numberOfLines={1}>
                  共 {orderedLocalLists.length} 个歌单（自建 {ownLists.length} 个）· 点击{playlistsExpanded ? '收起' : '展开'}
                </Text>
              </View>
              <View style={[mineStyles.countBadge, { backgroundColor: c.accentSoft }]}>
                <Text size={10} color={c.accent} style={{ fontWeight: '700' }}>
                  {orderedLocalLists.length} 个
                </Text>
              </View>
              <View
                style={[
                  mineStyles.chevronWrap,
                  { transform: [{ rotate: playlistsExpanded ? '90deg' : '0deg' }] },
                ]}
              >
                <Icon name="chevron-right" rawSize={16} color={c.muted} />
              </View>
            </TouchableOpacity>

            {playlistsExpanded ? (
              <View style={[mineStyles.expandedBody, { borderTopColor: c.line }]}>
                <View style={mineStyles.groupBar}>
                  <View style={mineStyles.groupTabs}>
                    {([
                      ['all', `全部歌单 (${orderedLocalLists.length})`],
                      ['own', `自建歌单 (${ownLists.length})`],
                    ] as const).map(([tabId, label]) => {
                      const active = localGroupTab === tabId
                      return (
                        <TouchableOpacity
                          key={tabId}
                          onPress={() => setLocalGroupTab(tabId)}
                          hitSlop={HIT_SLOP}
                          style={[
                            mineStyles.groupTabBtn,
                            {
                              backgroundColor: active ? c.accentSoft : c.card,
                              borderColor: active ? c.accent : c.line,
                            },
                          ]}
                        >
                          <Text
                            size={12}
                            color={active ? c.accent : c.muted}
                            style={{ fontWeight: active ? '700' : '500' }}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                  <TouchableOpacity
                    onPress={() => createRef.current?.showCreate(0)}
                    hitSlop={HIT_SLOP}
                    style={[mineStyles.createBtn, { backgroundColor: c.card }]}
                  >
                    <Text size={12} color={c.accent} style={{ fontWeight: '600' }}>
                      + 新建
                    </Text>
                  </TouchableOpacity>
                </View>

                {visibleLocalLists.length ? (
                  <View>
                    {visibleLocalLists.map((list, idx) => (
                      <TouchableOpacity
                        key={list.id}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        onPress={() => openList(list.id)}
                        style={[
                          mineStyles.playlistRow,
                          idx > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
                        ]}
                      >
                        <Image url={covers[list.id]} style={mineStyles.playlistCover} />
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                            {list.name}
                          </Text>
                          <Text size={11} color={c.muted} numberOfLines={1}>
                            {counts[list.id] == null ? '正在读取…' : `${counts[list.id]} 首歌曲`}
                          </Text>
                        </View>
                        <Icon name="chevron-right" rawSize={15} color={c.muted} />
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : (
                  <View style={mineStyles.emptyBox}>
                    <Text size={14} color={c.text} style={styles.bold}>
                      还没有自建歌单
                    </Text>
                    <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                      为喜欢的音乐建一个专属收藏；也可以去「在线」页展开 QQ / 网易云账号歌单。
                    </Text>
                    <TouchableOpacity
                      onPress={() => createRef.current?.showCreate(0)}
                      style={[mineStyles.emptyBtn, { backgroundColor: c.accent }]}
                    >
                      <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                        立即新建歌单
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            ) : null}
          </View>
        </View>

        <SectionTitle title="音乐管理" />
        <ActionRows
          items={[
            {
              title: '展开本地歌单',
              detail: '先展开试听列表、收藏与全部自建歌单，再点选进入',
              icon: 'album',
              badge: `${orderedLocalLists.length} 个`,
              onPress: expandLocalPlaylists,
            },
            {
              title: '在线账号歌单',
              detail: '展开查看 QQ 音乐与网易云账号歌单',
              icon: 'love-filled',
              onPress: () => setNavActiveId('nav_my_playlist'),
            },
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

const mineStyles = StyleSheet.create({
  accordionCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  accordionHeader: {
    minHeight: 68,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerCover: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  headerIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  chevronWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandedBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
  },
  groupBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  groupTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  groupTabBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 9,
    paddingHorizontal: 4,
  },
  playlistCover: {
    width: 48,
    height: 48,
    borderRadius: 10,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 18,
    paddingHorizontal: 12,
    gap: 8,
  },
  emptyBtn: {
    minHeight: 38,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
})
