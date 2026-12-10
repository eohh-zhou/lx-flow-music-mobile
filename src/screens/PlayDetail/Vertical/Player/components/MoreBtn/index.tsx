import { createStyle, toast } from '@/utils/tools'
import { View, TouchableOpacity } from 'react-native'
import PlayModeBtn from './PlayModeBtn'
import MusicAddBtn from './MusicAddBtn'
import CommentBtn from './CommentBtn'
import { memo, useRef, useCallback, useEffect } from 'react'
import Btn from './Btn'
import { type Position } from '@/screens/Home/Views/Mylist/MusicList/ListMenu'
import PlayDetailMenu, { type PlayDetailMenuType, type SelectInfo } from '@/screens/PlayDetail/components/PlayDetailMenu'
import playerState from '@/store/player/state'
import { handleDislikeMusic, handleShare, handleShowMusicSourceDetail } from '@/screens/Home/Views/Mylist/MusicList/listAction'
import { handleLikeMusic, handleShowAlbumDetail, handleShowArtistDetail } from '@/components/OnlineList/listAction'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import MusicDownloadModal, { type MusicDownloadModalType } from '@/screens/Home/Views/Mylist/MusicList/MusicDownloadModal'
import settingState from '@/store/setting/state'
import { getMvUrl } from '@/utils/musicSdk/wy/mv.js'
import SimilarSongsModal, { type SimilarSongsModalType } from '@/components/SimilarSongsModal'
import { isOneDriveMusicInfo } from '@/core/oneDrive/utils'
import { usePlayMusicInfo, useTempPlayList } from '@/store/player/hook'
import { useFlowColors } from '@/theme/flow'
import Text from '@/components/common/Text'

export default memo(({ componentId, onOpenQueue }: { componentId: string; onOpenQueue?: () => void }) => {
  const c = useFlowColors()
  const menuRef = useRef<PlayDetailMenuType>(null)
  const moreBtnRef = useRef<TouchableOpacity>(null)
  const musicAddModalRef = useRef<MusicAddModalType>(null)
  const musicDownloadModalRef = useRef<MusicDownloadModalType>(null)
  const similarSongsModalRef = useRef<SimilarSongsModalType>(null)
  const playMusicInfo = usePlayMusicInfo()
  const tempPlayList = useTempPlayList()
  const isOneDrive = isOneDriveMusicInfo(playMusicInfo.musicInfo)

  useEffect(() => {
    const handleMusicChange = () => {}
    global.state_event.on('playerMusicInfoChanged', handleMusicChange)
    global.state_event.on('wyLikedListChanged', handleMusicChange)

    return () => {
      global.state_event.off('playerMusicInfoChanged', handleMusicChange)
      global.state_event.off('wyLikedListChanged', handleMusicChange)
    }
  }, [])

  const handleShowMenu = useCallback(() => {
    const musicInfo = playerState.playMusicInfo.musicInfo
    if (!musicInfo) return

    moreBtnRef.current?.measure((fx, fy, width, height, px, py) => {
      const position: Position = {
        x: Math.ceil(px),
        y: Math.ceil(py),
        w: Math.ceil(width),
        h: Math.ceil(height),
      }
      menuRef.current?.show({ musicInfo: 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo }, position)
    })
  }, [])

  const onAdd = (info: SelectInfo) => {
    musicAddModalRef.current?.show({
      musicInfo: info.musicInfo,
      isMove: false,
      listId: playerState.playMusicInfo.listId!,
    })
  }

  const onDownload = (info: SelectInfo) => {
    if (settingState.setting['download.enable']) {
      musicDownloadModalRef.current?.show(info.musicInfo)
    }
  }

  const onCopyName = (info: SelectInfo) => {
    handleShare(info.musicInfo)
  }

  const onArtistDetail = (info: SelectInfo) => {
    if (info.musicInfo.source !== 'local') {
      handleShowArtistDetail(componentId, info.musicInfo)
    }
  }

  const onAlbumDetail = (info: SelectInfo) => {
    if (info.musicInfo.source !== 'local') {
      handleShowAlbumDetail(componentId, info.musicInfo)
    }
  }

  const onSimilarSongs = (info: SelectInfo) => {
    similarSongsModalRef.current?.show(info.musicInfo)
  }

  const onMusicSourceDetail = (info: SelectInfo) => {
    void handleShowMusicSourceDetail(info.musicInfo)
  }

  const onDislikeMusic = (info: SelectInfo) => {
    void handleDislikeMusic(info.musicInfo)
  }

  const onPlayMv = useCallback((info: SelectInfo) => {
    const mvId = (info.musicInfo.meta as any).mv
    if (!mvId) return
    getMvUrl(mvId)
      .then((data) => {
        global.app_event.showVideoPlayer(data.url)
      })
      .catch((err) => {
        toast(err.message || '获取MV失败')
      })
  }, [])

  const onLike = (info: SelectInfo) => {
    if (info.musicInfo.source === 'wy') {
      handleLikeMusic(info.musicInfo as LX.Music.MusicInfoOnline)
    }
  }

  return (
    <>
      <View style={styles.container}>
        <PlayModeBtn />
        <MusicAddBtn />
        {isOneDrive ? null : <CommentBtn />}
        {onOpenQueue ? (
          <View style={styles.queueWrap}>
            <Btn icon="svg:queue" color={c.text} onPress={onOpenQueue} />
            {tempPlayList.length > 0 ? (
              <View style={[styles.queueBadge, { backgroundColor: c.accent }]} pointerEvents="none">
                <Text size={9} color={c.onAccent} style={{ fontWeight: '700' }}>
                  {tempPlayList.length > 99 ? '99+' : String(tempPlayList.length)}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        <Btn icon="dots-vertical" color={c.text} onPress={handleShowMenu} ref={moreBtnRef} />
      </View>

      <PlayDetailMenu
        ref={menuRef}
        onAdd={onAdd}
        onLike={onLike}
        onDownload={onDownload}
        onCopyName={onCopyName}
        onArtistDetail={onArtistDetail}
        onAlbumDetail={onAlbumDetail}
        onSimilarSongs={onSimilarSongs}
        onMusicSourceDetail={onMusicSourceDetail}
        onDislikeMusic={onDislikeMusic}
        onPlayMv={onPlayMv}
      />
      <MusicAddModal ref={musicAddModalRef} />
      {settingState.setting['download.enable'] && (
        <MusicDownloadModal ref={musicDownloadModalRef} onDownloadInfo={() => {}} />
      )}
      <SimilarSongsModal ref={similarSongsModalRef} />
    </>
  )
})

const styles = createStyle({
  container: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  queueWrap: {
    position: 'relative',
  },
  queueBadge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
