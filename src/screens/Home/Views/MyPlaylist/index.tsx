import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Keyboard, ScrollView, StyleSheet, View } from 'react-native'
import { useWySubscribedPlaylists } from '@/store/user/hook.ts'
import { useTheme } from '@/store/theme/hook'
import SonglistDetail from '../../../SonglistDetail'
import { type ListInfoItem } from '@/store/songlist/state'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import AccountPlaylistSection from '../FlowHub/AccountPlaylistSection'
import { SectionTitle, styles as flowStyles } from '../FlowHub/components'
import MusicInfoOnline = LX.Music.MusicInfoOnline

export default memo(() => {
  const playlists = useWySubscribedPlaylists()
  const theme = useTheme()
  const [selectedPlaylist, setSelectedPlaylist] = useState<ListInfoItem | null>(null)
  const [scrollToMusicInfo, setScrollToMusicInfo] = useState<MusicInfoOnline | null>(null)
  const selectedPlaylistRef = useRef(selectedPlaylist)
  selectedPlaylistRef.current = selectedPlaylist

  useEffect(() => {
    const handleJumpPosition = async () => {
      let listId = playerState.playMusicInfo.listId
      if (listId === LIST_IDS.TEMP) listId = listState.tempListMeta.id
      if (!listId?.startsWith('wy__')) return

      const playlistId = listId.replace('wy__', '')
      const targetPlaylist = playlists.find((p) => String(p.id) === playlistId) as
        | (typeof playlists)[number] & { creator?: { nickname?: string }; playCount?: number | string }
        | undefined

      if (targetPlaylist) {
        const playlistInfo: ListInfoItem = {
          id: String(targetPlaylist.id),
          name: targetPlaylist.name,
          author: targetPlaylist.creator?.nickname ?? '网易云音乐',
          img: targetPlaylist.coverImgUrl,
          play_count: targetPlaylist.playCount != null ? String(targetPlaylist.playCount) : '',
          desc: targetPlaylist.description,
          source: 'wy',
          userId: targetPlaylist.userId,
          total: targetPlaylist.trackCount,
        }
        const currentMusic = playerState.playMusicInfo.musicInfo
        const musicInfo =
          currentMusic && 'progress' in currentMusic
            ? currentMusic.metadata.musicInfo
            : currentMusic
        if (musicInfo) setScrollToMusicInfo(musicInfo as MusicInfoOnline)
        setSelectedPlaylist(playlistInfo)
      }
    }

    global.app_event.on('jumpListPosition', handleJumpPosition)
    return () => {
      global.app_event.off('jumpListPosition', handleJumpPosition)
    }
  }, [playlists])

  useEffect(() => {
    const onBackPress = () => {
      if (selectedPlaylistRef.current) {
        if (commonState.componentIds.length > 1) {
          return false
        }
        if (commonState.navActiveId !== 'nav_my_playlist') {
          return false
        }
        setSelectedPlaylist(null)
        setScrollToMusicInfo(null)
        return true
      }
      return false
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress)
    return () => subscription.remove()
  }, [])

  const handleItemPress = useCallback((playlistInfo: ListInfoItem) => {
    setScrollToMusicInfo(null)
    setSelectedPlaylist(playlistInfo)
  }, [])

  const handleBack = useCallback(() => {
    setSelectedPlaylist(null)
    setScrollToMusicInfo(null)
  }, [])

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        onScrollBeginDrag={Keyboard.dismiss}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={flowStyles.page}
        style={selectedPlaylist ? { opacity: 0 } : undefined}
        pointerEvents={selectedPlaylist ? 'none' : 'auto'}
      >
        <SectionTitle title="在线账号歌单" />
        <AccountPlaylistSection onOpenPlaylist={handleItemPress} />
      </ScrollView>
      {selectedPlaylist ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme['c-content-background'] }]}>
          <SonglistDetail
            info={selectedPlaylist}
            onBack={handleBack}
            initialScrollToInfo={scrollToMusicInfo}
          />
        </View>
      ) : null}
    </View>
  )
})
