import { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import FlowIcon from '@/components/common/FlowIcon'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import PlayingIcon from '@/components/common/PlayingIcon'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import { useFlowColors } from '@/theme/flow'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { createUserList, setTempList, setFetchingListStatus } from '@/core/list'
import { playList } from '@/core/player/player'
import { clearPlayedList } from '@/core/player/playedList'
import { addTempPlayList } from '@/core/player/tempPlayList'
import listState from '@/store/list/state'
import commonState from '@/store/common/state'
import { LIST_IDS } from '@/config/constant'
import { FLOW_LOCAL_LIST_ID } from '@/config/flowLibrary'
import { selectManagedFolder } from '@/utils/fs'
import { scanAudioFiles } from '@/utils/localMediaMetadata'
import { toast } from '@/utils/tools'
import { navigations } from '@/navigation'
import { handleImportMediaFile } from '../Mylist/MyList/listAction'
import { handleShare } from '../Mylist/MusicList/listAction'
import { SectionTitle, styles } from './components'
import useLibrarySnapshot from './useLibrarySnapshot'

type LocalSort = 'default' | 'name' | 'duration'

const parseSeconds = (interval?: string | null): number => {
  if (!interval) return 0
  return String(interval)
    .split(':')
    .reduce((acc, p) => acc * 60 + (Number(p) || 0), 0)
}

export default () => {
  const c = useFlowColors()
  const playingMusic = usePlayerMusicInfo()
  const { localTracks, downloads, loading, error, refresh } = useLibrarySnapshot()
  const [importing, setImporting] = useState(false)
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<LocalSort>('default')
  const busy = useRef(false)
  const addRef = useRef<MusicAddModalType>(null)

  const completedDownloads = useMemo(
    () => downloads.filter((task) => task.status === 'completed').length,
    [downloads]
  )

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q
      ? localTracks.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            (item.singer || '').toLowerCase().includes(q) ||
            (item.meta?.albumName || '').toLowerCase().includes(q)
        )
      : localTracks
    if (sortBy === 'name') {
      return [...base].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    }
    if (sortBy === 'duration') {
      return [...base].sort((a, b) => parseSeconds(b.interval) - parseSeconds(a.interval))
    }
    return base
  }, [localTracks, query, sortBy])

  const importFolder = async () => {
    if (busy.current) return
    busy.current = true
    setImporting(true)
    try {
      const folder = await selectManagedFolder(true)
      if (!folder?.path) return
      if (!(await scanAudioFiles(folder.path)).length) {
        toast('这个文件夹里没有找到音频文件')
        return
      }
      let list = listState.allList.find((item) => item.id === FLOW_LOCAL_LIST_ID)
      if (!list) {
        list = { id: FLOW_LOCAL_LIST_ID, name: '本地音乐', locationUpdateTime: Date.now() }
        await createUserList(0, [list])
      }
      await handleImportMediaFile(list, folder.path)
      await refresh()
    } catch {
      toast('导入未完成，请重新选择可访问的音乐文件夹')
    } finally {
      setFetchingListStatus(FLOW_LOCAL_LIST_ID, false)
      busy.current = false
      setImporting(false)
    }
  }

  const play = async (index: number) => {
    if (!filteredTracks[index]) return
    try {
      await setTempList(FLOW_LOCAL_LIST_ID, filteredTracks)
      clearPlayedList()
      await playList(LIST_IDS.TEMP, index)
    } catch {
      toast('播放失败，请确认音乐文件仍在原来的位置')
    }
  }

  return (
    <>
      <FlatList
        data={filteredTracks}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.page}
        ListHeaderComponent={
          <>
            {/* 顶部视觉双卡：扫描导入与下载管理 */}
            <View style={localStyles.topGrid}>
              <TouchableOpacity
                activeOpacity={0.82}
                accessibilityRole="button"
                disabled={importing}
                onPress={() => {
                  void importFolder()
                }}
                style={[localStyles.statCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
              >
                <View style={localStyles.statCardHead}>
                  <View style={[localStyles.statIcon, { backgroundColor: c.accentSoft }]}>
                    {importing ? (
                      <ActivityIndicator size="small" color={c.accent} />
                    ) : (
                      <FlowIcon name="add_folder" size={20} color={c.accent} />
                    )}
                  </View>
                  <Text size={19} color={c.text} style={localStyles.statNum}>
                    {loading ? '—' : localTracks.length}
                  </Text>
                </View>
                <Text size={14} color={c.text} style={{ fontWeight: '700' }}>
                  {importing ? '正在扫描导入…' : '导入本地音乐'}
                </Text>
                <Text size={11} color={c.muted} numberOfLines={1}>
                  选择手机音频文件夹
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                accessibilityRole="button"
                onPress={() => {
                  void navigations.pushDownloadManagerScreen(commonState.componentIds[0].id)
                }}
                style={[localStyles.statCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
              >
                <View style={localStyles.statCardHead}>
                  <View style={[localStyles.statIcon, { backgroundColor: 'rgba(59, 130, 246, 0.13)' }]}>
                    <FlowIcon name="download-2" size={20} color="#3B82F6" />
                  </View>
                  <Text size={19} color={c.text} style={localStyles.statNum}>
                    {completedDownloads}
                  </Text>
                </View>
                <Text size={14} color={c.text} style={{ fontWeight: '700' }}>
                  下载管理
                </Text>
                <Text size={11} color={c.muted} numberOfLines={1}>
                  查看任务与已下载曲目
                </Text>
              </TouchableOpacity>
            </View>

            <SectionTitle
              title={`设备歌曲${loading ? '' : ` · ${filteredTracks.length}`}`}
              action={filteredTracks.length ? '播放全部' : undefined}
              onPress={() => {
                void play(0)
              }}
            />
            {localTracks.length > 0 ? (
              <View style={localStyles.toolbar}>
                <View style={[localStyles.searchWrap, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
                  <Icon name="search-2" size={14} color={c.muted} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder="搜索本地歌名 / 歌手 / 专辑"
                    placeholderTextColor={c.muted}
                    style={[localStyles.searchInput, { color: c.text }]}
                  />
                  {query ? (
                    <TouchableOpacity onPress={() => setQuery('')} style={{ padding: 4 }}>
                      <Icon name="close" size={12} color={c.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={localStyles.sortRow}>
                  {([
                    ['default', '默认'],
                    ['name', '名称'],
                    ['duration', '时长'],
                  ] as const).map(([key, label]) => {
                    const active = sortBy === key
                    return (
                      <TouchableOpacity
                        key={key}
                        onPress={() => setSortBy(key)}
                        style={[
                          localStyles.sortChip,
                          {
                            backgroundColor: active ? c.accentSoft : c.glass,
                            borderColor: active ? c.accent : c.glassLine,
                          },
                        ]}
                      >
                        <Text size={11} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>
            ) : null}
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
          </>
        }
        ListEmptyComponent={
          <View style={[localStyles.emptyCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            {loading ? (
              <ActivityIndicator color={c.accent} />
            ) : query ? (
              <>
                <Text size={15} color={c.text} style={styles.bold}>
                  没有匹配的本地歌曲
                </Text>
                <TouchableOpacity onPress={() => setQuery('')} style={[localStyles.emptyBtn, { backgroundColor: c.accentSoft }]}>
                  <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
                    清除筛选条件
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <View style={[localStyles.emptyIconCircle, { backgroundColor: c.accentSoft }]}>
                  <FlowIcon name="sd-card" size={28} color={c.accent} />
                </View>
                <Text size={16} color={c.text} style={{ fontWeight: '700' }}>
                  把手机里的音乐带进来
                </Text>
                <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 19 }}>
                  扫描导入设备文件夹中的本地音频，或在离线下载完成后统一在这里收听。
                </Text>
                <TouchableOpacity
                  disabled={importing}
                  onPress={() => {
                    void importFolder()
                  }}
                  style={[localStyles.emptyPrimaryBtn, { backgroundColor: c.accent }]}
                >
                  <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                    {importing ? '正在扫描…' : '选择文件夹导入'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const isPlaying = playingMusic.id === item.id
          return (
            <View
              style={[
                localStyles.trackRow,
                {
                  backgroundColor: isPlaying ? c.accentSoft : c.glass,
                  borderColor: isPlaying ? c.accent : c.glassLine,
                },
              ]}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`播放：${item.name}`}
                onPress={() => {
                  void play(index)
                }}
                style={localStyles.trackMain}
              >
                <View style={localStyles.coverWrap}>
                  <Image url={item.meta.picUrl} style={localStyles.cover} />
                  {isPlaying ? (
                    <View style={localStyles.coverMask}>
                      <PlayingIcon color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
                  <Text size={14} color={isPlaying ? c.accent : c.text} numberOfLines={1} style={styles.bold}>
                    {item.name}
                  </Text>
                  <Text size={11} color={c.muted} numberOfLines={1}>
                    {item.singer || '本地音频'}
                    {item.interval ? ` · ${item.interval}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`插队播放：${item.name}`}
                onPress={() => {
                  addTempPlayList([{ listId: FLOW_LOCAL_LIST_ID, musicInfo: item, isTop: true }])
                  toast(`《${item.name}》已加入下一首播放`)
                }}
                style={localStyles.iconBtn}
              >
                <SvgIcon name="queue" size={16} color={c.muted} />
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`加入歌单：${item.name}`}
                onPress={() => addRef.current?.show({ musicInfo: item, listId: FLOW_LOCAL_LIST_ID, isMove: false })}
                style={localStyles.iconBtn}
              >
                <FlowIcon name="add-music" size={19} color={c.muted} />
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`分享：${item.name}`}
                onPress={() => handleShare(item)}
                style={localStyles.iconBtn}
              >
                <Icon name="share" size={15} color={c.muted} />
              </TouchableOpacity>
            </View>
          )
        }}
      />
      <MusicAddModal ref={addRef} />
    </>
  )
}

const localStyles = StyleSheet.create({
  topGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 4,
  },
  statCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 5,
    minHeight: 112,
  },
  statCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  statIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statNum: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  toolbar: {
    gap: 8,
    marginBottom: 10,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 4,
  },
  sortRow: {
    flexDirection: 'row',
    gap: 6,
  },
  sortChip: {
    minHeight: 34,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  emptyCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 30,
    paddingHorizontal: 22,
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  emptyIconCircle: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyBtn: {
    minHeight: 38,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  emptyPrimaryBtn: {
    minHeight: 42,
    paddingHorizontal: 22,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingLeft: 10,
    paddingRight: 4,
    marginBottom: 8,
  },
  trackMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 8,
  },
  coverWrap: {
    width: 48,
    height: 48,
    borderRadius: 11,
    overflow: 'hidden',
    position: 'relative',
  },
  cover: {
    width: 48,
    height: 48,
    borderRadius: 11,
  },
  coverMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtn: {
    width: 38,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
