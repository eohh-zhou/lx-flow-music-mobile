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
import { ActionGrid, SectionTitle, styles } from './components'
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
            <ActionGrid
              items={[
                {
                  title: importing ? '正在导入…' : '导入音乐',
                  detail: '扫描手机里的音频文件夹',
                  icon: 'add_folder',
                  onPress: () => {
                    void importFolder()
                  },
                },
                {
                  title: '下载管理',
                  detail: `${downloads.filter((task) => task.status === 'completed').length} 首已下载`,
                  icon: 'download-2',
                  onPress: () => {
                    void navigations.pushDownloadManagerScreen(commonState.componentIds[0].id)
                  },
                },
              ]}
            />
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
          <View style={{ paddingVertical: 35, alignItems: 'center', gap: 12 }}>
            {loading ? (
              <ActivityIndicator color={c.accent} />
            ) : query ? (
              <>
                <Text size={15} color={c.text} style={styles.bold}>
                  没有匹配的本地歌曲
                </Text>
                <TouchableOpacity onPress={() => setQuery('')}>
                  <Text size={12} color={c.accent}>
                    清除筛选条件
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <FlowIcon name="sd-card" size={42} color={c.muted} />
                <Text size={17} color={c.text} style={styles.bold}>
                  把手机里的音乐带进来
                </Text>
                <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 20 }}>
                  导入文件夹中的音频，或在下载完成后离线收听。
                </Text>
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
                  borderBottomColor: c.line,
                  backgroundColor: isPlaying ? c.accentSoft : 'transparent',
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
  toolbar: {
    gap: 8,
    marginBottom: 8,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: 12,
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
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 0.5,
    borderRadius: 10,
    paddingHorizontal: 4,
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
    width: 46,
    height: 46,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  cover: {
    width: 46,
    height: 46,
    borderRadius: 10,
  },
  coverMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtn: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
