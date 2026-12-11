import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  FlatList,
  Modal,
  StatusBar as RNStatusBar,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { useStatusbarHeight } from '@/store/common/hook'
import { getListMusics } from '@/core/list'
import { playList } from '@/core/player/player'
import { setNavActiveId } from '@/core/common'
import { type ListInfoItem } from '@/store/songlist/state'
import { formatPlayCount } from '@/utils'
import {
  searchMyPlaylistsAndSongs,
  type LocalPlaylistSummary,
  type MatchedLocalPlaylist,
  type MatchedSongItem,
  type OnlinePlaylistSummary,
  type SearchableSong,
} from './mineSearchUtils'

interface Props {
  visible: boolean
  localLists: LocalPlaylistSummary[]
  songsByListId: Record<string, SearchableSong[]>
  covers: Record<string, string>
  onlinePlaylists: OnlinePlaylistSummary[]
  onClose: () => void
  onOpenLocalPlaylist: (listId: string) => void
  onOpenOnlinePlaylist: (info: ListInfoItem) => void
}

type SearchRow =
  | { kind: 'section'; key: string; title: string; count: number }
  | { kind: 'local_playlist'; key: string; item: MatchedLocalPlaylist }
  | { kind: 'online_playlist'; key: string; item: OnlinePlaylistSummary }
  | { kind: 'song'; key: string; item: MatchedSongItem }

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

export default memo(
  ({
    visible,
    localLists,
    songsByListId,
    covers,
    onlinePlaylists,
    onClose,
    onOpenLocalPlaylist,
    onOpenOnlinePlaylist,
  }: Props) => {
    const c = useFlowColors()
    const statusbarHeight = useStatusbarHeight()
    const [query, setQuery] = useState('')
    const inputRef = useRef<TextInput>(null)

    useEffect(() => {
      if (visible) {
        setQuery('')
        const timer = setTimeout(() => {
          inputRef.current?.focus()
        }, 120)
        return () => clearTimeout(timer)
      }
    }, [visible])

    const totalSongs = useMemo(
      () => localLists.reduce((sum, list) => sum + (songsByListId[list.id]?.length ?? 0), 0),
      [localLists, songsByListId]
    )

    const result = useMemo(
      () =>
        searchMyPlaylistsAndSongs({
          query,
          localLists,
          songsByListId,
          covers,
          onlinePlaylists,
        }),
      [query, localLists, songsByListId, covers, onlinePlaylists]
    )

    const rows = useMemo<SearchRow[]>(() => {
      const list: SearchRow[] = []
      const playlistCount = result.localPlaylists.length + result.onlinePlaylists.length
      if (playlistCount > 0) {
        list.push({ kind: 'section', key: 'sec_playlists', title: '匹配的歌单', count: playlistCount })
        for (const pl of result.localPlaylists) {
          list.push({ kind: 'local_playlist', key: `lpl_${pl.id}`, item: pl })
        }
        for (const pl of result.onlinePlaylists) {
          list.push({ kind: 'online_playlist', key: `opl_${pl.source}_${pl.id}`, item: pl })
        }
      }
      if (result.songs.length > 0) {
        list.push({ kind: 'section', key: 'sec_songs', title: '歌单中的歌曲', count: result.songs.length })
        for (const s of result.songs) {
          list.push({ kind: 'song', key: `song_${s.key}`, item: s })
        }
      }
      return list
    }, [result])

    const handlePlayMatchedSong = (match: MatchedSongItem) => {
      onClose()
      void getListMusics(match.listId).then((songs) => {
        if (!songs.length) return
        const idx = songs.findIndex((s) => s.id === match.song.id)
        void playList(match.listId, idx >= 0 ? idx : Math.min(match.index, songs.length - 1))
      })
    }

    const handleJumpGlobalSearch = () => {
      const q = query.trim()
      onClose()
      setNavActiveId('nav_search')
      if (q) {
        setTimeout(() => {
          global.app_event.triggerSearch(q)
        }, 120)
      }
    }

    const trimmedQuery = query.trim()
    const bg = c.dark ? c.background : '#F9FAFB'

    return (
      <Modal visible={visible} statusBarTranslucent animationType="fade" onRequestClose={onClose}>
        {visible ? (
          <RNStatusBar
            backgroundColor="rgba(0,0,0,0)"
            barStyle={c.dark ? 'light-content' : 'dark-content'}
            translucent={true}
          />
        ) : null}
        <View style={[searchStyles.container, { backgroundColor: bg, paddingTop: statusbarHeight + 8 }]}>
          {/* 顶部搜索栏 */}
          <View style={searchStyles.topBar}>
            <View
              style={[
                searchStyles.inputBox,
                { backgroundColor: c.glass, borderColor: c.glassLine },
              ]}
            >
              <Icon name="search-2" rawSize={18} color={c.muted} />
              <TextInput
                ref={inputRef}
                value={query}
                onChangeText={setQuery}
                placeholder="搜索我的歌单、歌曲或歌手…"
                placeholderTextColor={c.muted}
                returnKeyType="search"
                style={[searchStyles.input, { color: c.text }]}
              />
              {trimmedQuery ? (
                <TouchableOpacity hitSlop={HIT_SLOP} onPress={() => setQuery('')}>
                  <Icon name="close" rawSize={15} color={c.muted} />
                </TouchableOpacity>
              ) : null}
            </View>
            <TouchableOpacity hitSlop={HIT_SLOP} onPress={onClose} style={searchStyles.cancelBtn}>
              <Text size={14} color={c.text} style={{ fontWeight: '600' }}>
                取消
              </Text>
            </TouchableOpacity>
          </View>

          {!trimmedQuery ? (
            <View style={searchStyles.idleWrap}>
              <Text size={12} color={c.muted}>
                在我的 {localLists.length} 个本地歌单（共 {totalSongs} 首歌曲）
                {onlinePlaylists.length ? `及 ${onlinePlaylists.length} 个已加载在线歌单` : ''}
                中搜索
              </Text>

              {localLists.length > 0 ? (
                <View style={searchStyles.quickLists}>
                  <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
                    快速进入歌单
                  </Text>
                  <View style={searchStyles.chipWrap}>
                    {localLists.slice(0, 8).map((pl) => (
                      <TouchableOpacity
                        key={pl.id}
                        activeOpacity={0.78}
                        onPress={() => {
                          onClose()
                          onOpenLocalPlaylist(pl.id)
                        }}
                        style={[
                          searchStyles.chip,
                          { backgroundColor: c.glass, borderColor: c.glassLine },
                        ]}
                      >
                        <Text size={12} color={c.text} numberOfLines={1}>
                          {pl.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          ) : rows.length === 0 ? (
            <View style={searchStyles.emptyWrap}>
              <Text size={15} color={c.text} style={{ fontWeight: '600' }}>
                在你的歌单里没找到「{trimmedQuery}」
              </Text>
              <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                仅搜索已收藏/自建歌单内的歌单名、歌名、歌手与专辑
              </Text>
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={handleJumpGlobalSearch}
                style={[searchStyles.globalBtn, { backgroundColor: c.accentSoft }]}
              >
                <Text size={13} color={c.accent} style={{ fontWeight: '700' }}>
                  去全网曲库搜索「{trimmedQuery}」›
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(item) => item.key}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={searchStyles.listContent}
              renderItem={({ item }) => {
                if (item.kind === 'section') {
                  return (
                    <View style={searchStyles.sectionHeader}>
                      <Text size={13} color={c.muted} style={{ fontWeight: '700' }}>
                        {item.title} · {item.count}
                      </Text>
                    </View>
                  )
                }

                if (item.kind === 'local_playlist') {
                  const pl = item.item
                  return (
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => {
                        onClose()
                        onOpenLocalPlaylist(pl.id)
                      }}
                      style={[searchStyles.rowCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
                    >
                      <Image url={pl.cover} style={searchStyles.cover} />
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                          {pl.name}
                        </Text>
                        <Text size={11} color={c.muted} numberOfLines={1}>
                          本地歌单 · {pl.count} 首歌曲
                        </Text>
                      </View>
                      <Icon name="chevron-right" rawSize={15} color={c.muted} />
                    </TouchableOpacity>
                  )
                }

                if (item.kind === 'online_playlist') {
                  const pl = item.item
                  return (
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => {
                        onClose()
                        onOpenOnlinePlaylist({
                          id: pl.id,
                          name: pl.name,
                          author: pl.author || '',
                          img: pl.img || '',
                          play_count: pl.playCount ? formatPlayCount(Number(pl.playCount) || 0) : '',
                          desc: pl.desc || '',
                          source: pl.source,
                          userId: pl.userId != null ? String(pl.userId) : undefined,
                          total: pl.trackCount,
                        })
                      }}
                      style={[searchStyles.rowCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
                    >
                      <Image url={pl.img} style={searchStyles.cover} />
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                          {pl.name}
                        </Text>
                        <Text size={11} color={c.muted} numberOfLines={1}>
                          {pl.source === 'tx' ? 'QQ 音乐在线歌单' : '网易云在线歌单'}
                          {pl.trackCount != null ? ` · ${pl.trackCount} 首` : ''}
                        </Text>
                      </View>
                      <Icon name="chevron-right" rawSize={15} color={c.muted} />
                    </TouchableOpacity>
                  )
                }

                const match = item.item
                const subtitle = [match.song.singer, match.song.meta?.albumName]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => handlePlayMatchedSong(match)}
                    style={[searchStyles.rowCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
                  >
                    <Image url={match.song.meta?.picUrl} style={searchStyles.songCover} />
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                        {match.song.name}
                      </Text>
                      <Text size={11} color={c.muted} numberOfLines={1}>
                        {subtitle || '未知歌手'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      hitSlop={HIT_SLOP}
                      onPress={() => {
                        onClose()
                        onOpenLocalPlaylist(match.listId)
                      }}
                      style={[searchStyles.fromPill, { backgroundColor: c.accentSoft }]}
                    >
                      <Text size={10} color={c.accent} style={{ fontWeight: '600' }} numberOfLines={1}>
                        {match.listName}
                      </Text>
                    </TouchableOpacity>
                  </TouchableOpacity>
                )
              }}
            />
          )}
        </View>
      </Modal>
    )
  }
)

const searchStyles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 10,
  },
  inputBox: {
    flex: 1,
    minHeight: 42,
    borderRadius: 21,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  cancelBtn: {
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  idleWrap: {
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: 18,
  },
  quickLists: {
    gap: 10,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 160,
  },
  emptyWrap: {
    paddingHorizontal: 28,
    paddingTop: 64,
    alignItems: 'center',
    gap: 10,
  },
  globalBtn: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 8,
  },
  sectionHeader: {
    paddingTop: 10,
    paddingBottom: 2,
    paddingHorizontal: 2,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cover: {
    width: 46,
    height: 46,
    borderRadius: 10,
  },
  songCover: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  fromPill: {
    maxWidth: 88,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
})
