import { forwardRef, useImperativeHandle, useRef, useState, useEffect, useCallback, useMemo } from 'react'
import AnimatedSlideUpPanel, { type AnimatedSlideUpPanelType } from '@/components/common/AnimatedSlideUpPanel'
import { useI18n } from '@/lang'
import { FlatList, View, TouchableOpacity } from 'react-native'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
import playerState from '@/store/player/state'
import { getListMusicSync } from '@/utils/listManage'
import { usePlayInfo, usePlayerMusicInfo, useTempPlayList } from '@/store/player/hook'
import { playList, playNext } from '@/core/player/player'
import { addTempPlayList, clearTempPlayeList, removeTempPlayList } from '@/core/player/tempPlayList'
import { removeListMusics } from '@/core/list'
import { createStyle, toast } from '@/utils/tools'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT, LIST_IDS, MUSIC_TOGGLE_MODE } from '@/config/constant'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import MusicDownloadModal, { type MusicDownloadModalType } from '@/screens/Home/Views/Mylist/MusicList/MusicDownloadModal'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import listState from '@/store/list/state'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import OnlineListItem from '@/components/OnlineList/ListItem'
import ListMenu, { type ListMenuType, type Position, type SelectInfo } from '@/components/OnlineList/ListMenu'
import {
  handleDislikeMusic,
  handleLikeMusic,
  handleShowAlbumDetail,
  handleShowArtistDetail,
  handleShowMusicSourceDetail,
} from '@/components/OnlineList/listAction'
import { handleShare } from '@/screens/Home/Views/Mylist/MusicList/listAction'
import settingState from '@/store/setting/state'
import commonState from '@/store/common/state'
import SimilarSongsModal, { type SimilarSongsModalType } from '@/components/SimilarSongsModal'
import { getMvUrl } from '@/utils/musicSdk/wy/mv.js'
import { isOneDriveMusicInfo } from '@/core/oneDrive/utils'

export interface PlayerPlaylistType {
  show: () => void
}

const MODE_ORDER = [
  MUSIC_TOGGLE_MODE.listLoop,
  MUSIC_TOGGLE_MODE.random,
  MUSIC_TOGGLE_MODE.list,
  MUSIC_TOGGLE_MODE.singleLoop,
] as const

const MODE_META: Record<string, { label: string; icon: string }> = {
  [MUSIC_TOGGLE_MODE.listLoop]: { label: '列表循环', icon: 'list-loop' },
  [MUSIC_TOGGLE_MODE.random]: { label: '随机播放', icon: 'list-random' },
  [MUSIC_TOGGLE_MODE.list]: { label: '顺序播放', icon: 'list-order' },
  [MUSIC_TOGGLE_MODE.singleLoop]: { label: '单曲循环', icon: 'single-loop' },
  [MUSIC_TOGGLE_MODE.none]: { label: '播完暂停', icon: 'single' },
}

export default forwardRef<PlayerPlaylistType, {}>((props, ref) => {
  const panelRef = useRef<AnimatedSlideUpPanelType>(null)
  const flatListRef = useRef<FlatList>(null)
  const t = useI18n()
  const c = useFlowColors()
  const playerInfo = usePlayInfo()
  const playerMusicInfo = usePlayerMusicInfo()
  const tempPlayList = useTempPlayList()
  const togglePlayMethod = useSettingValue('player.togglePlayMethod')
  const [playlist, setPlaylist] = useState<LX.Player.PlayMusic[]>([])
  const [isVisible, setIsVisible] = useState(false)
  const musicDownloadModalRef = useRef<MusicDownloadModalType>(null)
  const listMenuRef = useRef<ListMenuType>(null)
  const musicAddModalRef = useRef<MusicAddModalType>(null)
  const similarSongsModalRef = useRef<SimilarSongsModalType>(null)
  const isShowAlbumName = useSettingValue('list.isShowAlbumName')
  const isShowInterval = useSettingValue('list.isShowInterval')
  const showCover = useSettingValue('list.isShowCover')
  const rowInfo = useRef({ rowNum: undefined, rowWidth: '100%' } as const).current

  const { activeIndex, totalCount } = useMemo(() => {
    if (!playlist.length) return { activeIndex: -1, totalCount: 0 }
    const index = playlist.findIndex(
      (item) => ('progress' in item ? item.metadata.musicInfo.id : item.id) === playerMusicInfo.id
    )
    return { activeIndex: index, totalCount: playlist.length }
  }, [playlist, playerMusicInfo.id])

  const refreshList = useCallback(() => {
    if (playerInfo.playerListId) {
      setPlaylist([...getListMusicSync(playerInfo.playerListId)])
    } else {
      setPlaylist([])
    }
  }, [playerInfo.playerListId])

  useImperativeHandle(ref, () => ({
    show() {
      setIsVisible(true)
      refreshList()
      panelRef.current?.setVisible(true)
    },
  }), [refreshList])

  useEffect(() => {
    if (isVisible) {
      refreshList()
    }
  }, [isVisible, refreshList])

  const scrollToActive = useCallback(() => {
    if (activeIndex > -1 && playlist.length > 0) {
      try {
        flatListRef.current?.scrollToIndex({
          index: activeIndex,
          viewPosition: 0.3,
          animated: true,
        })
      } catch {}
    }
  }, [activeIndex, playlist.length])

  useEffect(() => {
    if (isVisible && activeIndex > -1) {
      const timer = setTimeout(scrollToActive, 120)
      return () => clearTimeout(timer)
    }
  }, [isVisible, activeIndex, scrollToActive])

  const handleCycleMode = () => {
    const idx = MODE_ORDER.indexOf(togglePlayMethod as any)
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length]
    updateSetting({ 'player.togglePlayMethod': next })
    toast(MODE_META[next]?.label || '已切换播放模式')
  }

  const handlePlay = useCallback(
    (index: number) => {
      if (playerInfo.playerListId) {
        void playList(playerInfo.playerListId, index)
      }
    },
    [playerInfo.playerListId]
  )

  const handlePlayTempItem = useCallback((index: number) => {
    const target = playerState.tempPlayList[index]
    if (!target) return
    removeTempPlayList(index)
    addTempPlayList([{ listId: target.listId, musicInfo: target.musicInfo, isTop: true }])
    void playNext()
  }, [])

  const handleRemoveFromCurrentList = useCallback(
    (musicId: string) => {
      if (!playerInfo.playerListId) return
      void removeListMusics(playerInfo.playerListId, [musicId]).then(() => {
        refreshList()
        toast('已从当前播放队列移出')
      })
    },
    [playerInfo.playerListId, refreshList]
  )

  const handleShowMenu = useCallback((musicInfo: LX.Music.MusicInfo, index: number, position: Position) => {
    const adaptedMusicInfo = {
      ...musicInfo,
      source: musicInfo.source as LX.OnlineSource,
      meta: {
        ...musicInfo.meta,
        qualitys: (musicInfo as LX.Music.MusicInfoOnline).meta.qualitys || [],
        _qualitys: (musicInfo as LX.Music.MusicInfoOnline).meta._qualitys || {},
      },
    } as LX.Music.MusicInfoOnline

    listMenuRef.current?.show(
      {
        musicInfo: adaptedMusicInfo,
        index,
        single: true,
        selectedList: [],
      },
      position
    )
  }, [])

  const renderItem = ({ item, index }: { item: LX.Player.PlayMusic; index: number }) => {
    const originalMusicInfo = 'progress' in item ? item.metadata.musicInfo : item
    const isOneDrive = isOneDriveMusicInfo(originalMusicInfo)

    const renderableMusicInfo: LX.Music.MusicInfoOnline = {
      ...originalMusicInfo,
      id: originalMusicInfo.id,
      name: originalMusicInfo.name,
      singer: originalMusicInfo.singer,
      source: originalMusicInfo.source as LX.OnlineSource,
      interval: originalMusicInfo.interval,
      alias: originalMusicInfo.alias || null,
      artists: originalMusicInfo.artists || [],
      meta: {
        ...originalMusicInfo.meta,
        songId: originalMusicInfo.meta.songId,
        picUrl: originalMusicInfo.meta.picUrl,
        albumName: originalMusicInfo.meta.albumName,
        qualitys: (originalMusicInfo as LX.Music.MusicInfoOnline).meta.qualitys || [],
        _qualitys: (originalMusicInfo as LX.Music.MusicInfoOnline).meta._qualitys || {},
        fee: (originalMusicInfo as LX.Music.MusicInfoOnline).meta.fee ?? 0,
        originCoverType: (originalMusicInfo as LX.Music.MusicInfoOnline).meta.originCoverType ?? 0,
      },
    } as LX.Music.MusicInfoOnline

    const listIdForIcon =
      playerInfo.playerListId === LIST_IDS.TEMP ? listState.tempListMeta.id : playerInfo.playerListId

    return (
      <View style={styles.rowWrap}>
        <View style={{ flex: 1 }}>
          <OnlineListItem
            item={renderableMusicInfo}
            index={index}
            onPress={() => handlePlay(index)}
            onLongPress={() => {}}
            onShowMenu={(musicInfo, idx, position) => {
              handleShowMenu(originalMusicInfo, idx, position)
            }}
            selectedList={[]}
            playingId={playerMusicInfo.id}
            rowInfo={rowInfo}
            isShowAlbumName={isShowAlbumName}
            isShowInterval={isShowInterval}
            listId={listIdForIcon ?? undefined}
            showCover={showCover}
            hideMenu={isOneDrive}
          />
        </View>
        {playerInfo.playerListId === LIST_IDS.TEMP ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`从队列移出 ${originalMusicInfo.name}`}
            onPress={() => handleRemoveFromCurrentList(originalMusicInfo.id)}
            style={styles.removeRowBtn}
          >
            <Icon name="close" size={12} color={c.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
    )
  }

  const getItemLayout = useCallback(
    (_data: any, index: number) => ({
      length: scaleSizeH(LIST_ITEM_HEIGHT),
      offset: scaleSizeH(LIST_ITEM_HEIGHT) * index,
      index,
    }),
    []
  )

  const onMenuPlay = (info: SelectInfo) => {
    handlePlay(info.index)
  }

  const onAdd = (info: SelectInfo) => {
    musicAddModalRef.current?.show({
      musicInfo: info.musicInfo,
      isMove: false,
      listId: playerState.playMusicInfo.listId!,
    })
  }

  const onPlayLater = (info: SelectInfo) => {
    addTempPlayList([
      {
        listId: playerState.playMusicInfo.listId!,
        musicInfo: info.musicInfo,
        isTop: true,
      },
    ])
    toast('已插队到下一首播放')
  }

  const onDownload = (info: SelectInfo) => {
    musicDownloadModalRef.current?.show(info.musicInfo)
  }

  const onArtistDetail = (info: SelectInfo) => {
    requestAnimationFrame(() => {
      handleShowArtistDetail(commonState.componentIds[commonState.componentIds.length - 1]?.id!, info.musicInfo)
      panelRef.current?.setVisible(false)
    })
  }

  const onAlbumDetail = (info: SelectInfo) => {
    requestAnimationFrame(() => {
      handleShowAlbumDetail(commonState.componentIds[commonState.componentIds.length - 1]?.id!, info.musicInfo)
      panelRef.current?.setVisible(false)
    })
  }

  const onSimilarSongs = (info: SelectInfo) => {
    panelRef.current?.setVisible(false)
    similarSongsModalRef.current?.show(info.musicInfo)
  }

  const onLike = (info: SelectInfo) => {
    if (info.musicInfo.source === 'wy') {
      handleLikeMusic(info.musicInfo as LX.Music.MusicInfoOnline)
    }
  }

  const onMusicSourceDetail = (info: SelectInfo) => {
    panelRef.current?.setVisible(false)
    requestAnimationFrame(() => {
      handleShowMusicSourceDetail(info.musicInfo)
    })
  }

  const onPlayMv = (info: SelectInfo) => {
    const mvId = (info.musicInfo as LX.Music.MusicInfoOnline).meta.mv
    if (!mvId) return
    panelRef.current?.setVisible(false)
    getMvUrl(mvId)
      .then((data) => {
        global.app_event.showVideoPlayer(data.url)
      })
      .catch((err) => {
        toast(err.message || '获取MV失败')
      })
  }

  const modeMeta = MODE_META[togglePlayMethod] ?? MODE_META[MUSIC_TOGGLE_MODE.listLoop]

  const renderTempQueueHeader = () => {
    if (!tempPlayList.length) return null
    return (
      <View style={[styles.tempSection, { backgroundColor: c.card, borderBottomColor: c.line }]}>
        <View style={styles.tempHeader}>
          <View style={styles.tempTitleRow}>
            <SvgIcon name="queue" size={14} color={c.accent} />
            <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
              插队待播（{tempPlayList.length}）
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => {
              clearTempPlayeList()
              toast('已清空插队待播')
            }}
            style={[styles.miniPill, { backgroundColor: c.glass }]}
          >
            <Text size={11} color={c.muted}>
              清空插队
            </Text>
          </TouchableOpacity>
        </View>
        {tempPlayList.map((entry, idx) => {
          const info = 'progress' in entry.musicInfo ? entry.musicInfo.metadata.musicInfo : entry.musicInfo
          return (
            <View key={`${info.id}_${idx}`} style={[styles.tempRow, { borderTopColor: c.line }]}>
              <TouchableOpacity
                onPress={() => handlePlayTempItem(idx)}
                style={styles.tempRowMain}
                activeOpacity={0.7}
              >
                <View style={[styles.tempIdx, { backgroundColor: c.accentSoft }]}>
                  <Text size={10} color={c.accent} style={{ fontWeight: '700' }}>
                    {idx + 1}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text size={13} numberOfLines={1} color={c.text} style={{ fontWeight: '600' }}>
                    {info.name}
                  </Text>
                  <Text size={11} numberOfLines={1} color={c.muted}>
                    {info.singer || '未知歌手'}
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`移除插队 ${info.name}`}
                onPress={() => removeTempPlayList(idx)}
                style={styles.tempRemoveBtn}
              >
                <Icon name="close" size={12} color={c.muted} />
              </TouchableOpacity>
            </View>
          )
        })}
        <View style={[styles.sectionDivider, { borderTopColor: c.line }]}>
          <Text size={12} color={c.muted} style={{ fontWeight: '600' }}>
            当前播放列表（{totalCount} 首）
          </Text>
        </View>
      </View>
    )
  }

  return (
    <>
      <AnimatedSlideUpPanel ref={panelRef} onHide={() => setIsVisible(false)}>
        <View style={[styles.panelContent, { backgroundColor: c.bg }]}>
          <View style={[styles.header, { borderBottomColor: c.line }]}>
            <View style={styles.headerTitleContainer}>
              <TouchableOpacity
                onPress={handleCycleMode}
                style={[styles.modePill, { backgroundColor: c.glass, borderColor: c.glassLine }]}
              >
                <Icon name={modeMeta.icon} size={14} color={c.accent} />
                <Text size={12} color={c.text} style={{ fontWeight: '600' }}>
                  {modeMeta.label}
                </Text>
              </TouchableOpacity>
              <Text style={styles.countText} size={12} color={c.muted}>
                {activeIndex > -1 ? `${activeIndex + 1} / ${totalCount}` : `${totalCount} 首`}
              </Text>
            </View>
            <View style={styles.headerRight}>
              {activeIndex > -1 ? (
                <TouchableOpacity onPress={scrollToActive} style={[styles.miniPill, { backgroundColor: c.glass }]}>
                  <Text size={11} color={c.accent} style={{ fontWeight: '600' }}>
                    定位当前
                  </Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity onPress={() => panelRef.current?.setVisible(false)} style={styles.closeButton}>
                <Icon name="close" size={14} color={c.muted} />
              </TouchableOpacity>
            </View>
          </View>
          <FlatList
            ref={flatListRef}
            style={styles.list}
            data={playlist}
            renderItem={renderItem}
            ListHeaderComponent={renderTempQueueHeader}
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Text size={13} color={c.muted}>
                  {t('list_name_temp')}暂无歌曲
                </Text>
              </View>
            }
            keyExtractor={(item, index) => ('progress' in item ? item.id : item.id + '_' + index)}
            initialNumToRender={12}
            getItemLayout={tempPlayList.length === 0 ? getItemLayout : undefined}
          />
        </View>
      </AnimatedSlideUpPanel>

      <ListMenu
        ref={listMenuRef}
        onPlay={onMenuPlay}
        onPlayLater={onPlayLater}
        onAdd={onAdd}
        onDownload={onDownload}
        onCopyName={(info) => handleShare(info.musicInfo)}
        onMusicSourceDetail={onMusicSourceDetail}
        onDislikeMusic={(info) => {
          void handleDislikeMusic(info.musicInfo)
        }}
        onArtistDetail={onArtistDetail}
        onAlbumDetail={onAlbumDetail}
        onSimilarSongs={onSimilarSongs}
        onLike={onLike}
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
  panelContent: {
    flex: 1,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 10,
    borderBottomWidth: 0.5,
  },
  headerTitleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 0.5,
  },
  countText: {
    fontVariant: ['tabular-nums'],
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniPill: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    justifyContent: 'center',
  },
  closeButton: {
    padding: 12,
  },
  list: {
    flex: 1,
  },
  rowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  removeRowBtn: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  tempSection: {
    paddingHorizontal: 14,
    paddingTop: 10,
    borderBottomWidth: 0.5,
  },
  tempHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  tempTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tempRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 0.5,
    paddingVertical: 8,
  },
  tempRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  tempIdx: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tempRemoveBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionDivider: {
    borderTopWidth: 0.5,
    paddingVertical: 8,
    marginTop: 4,
  },
  emptyWrap: {
    paddingVertical: 48,
    alignItems: 'center',
  },
})
