import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import { SvgIcon } from '@/components/common/SvgIcon'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useIsPlay, usePlayerMusicInfo } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import playerState from '@/store/player/state'
import commonState from '@/store/common/state'
import settingState from '@/store/setting/state'
import { COMPONENT_IDS, LIST_IDS } from '@/config/constant'
import { navigations } from '@/navigation'
import { setScreenStatusBarStyle } from '@/navigation/utils'
import { addListMusics, overwriteListMusics, playOnlineList, removeListMusics } from '@/core/list'
import { togglePlay } from '@/core/player/player'
import { getListMusicSync } from '@/utils/listManage'
import { toast } from '@/utils/tools'
import { hasQQAuthCookie } from '@/utils/qqLogin'
import { hasWyAuthCookie } from '@/utils/wyLogin'
import {
  createRoamFeedbackState,
  extractPrimaryArtist,
  recordRoamLikeFeedback,
  recordRoamSkipFeedback,
  ROAM_CHANNELS,
  type RoamChannelId,
  type RoamTrackItem,
} from '@/core/roam/engine'
import {
  dislikeRoamTrack,
  fetchRoamBatch,
  prefetchRoamTrackUrl,
} from '@/core/roam/service'
import RoamCard from './RoamCard'

const QUICK_SKIP_MS = 3500
const POSITIVE_LISTEN_MS = 25000

export default memo(() => {
  const activeNavId = useNavActiveId()
  const statusbarHeight = useStatusbarHeight()
  const { height: winHeight } = useWindowSize()
  const playingMusic = usePlayerMusicInfo()
  const isPlaying = useIsPlay()

  const [pageHeight, setPageHeight] = useState(() => Math.max(400, Math.round(winHeight - 66)))
  const [channelId, setChannelId] = useState<RoamChannelId>('personal')
  const [items, setItems] = useState<RoamTrackItem[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [lovedIds, setLovedIds] = useState<Set<string>>(() => new Set())

  const listRef = useRef<FlatList<RoamTrackItem>>(null)
  const addModalRef = useRef<MusicAddModalType>(null)
  const itemsRef = useRef<RoamTrackItem[]>([])
  itemsRef.current = items
  const currentIndexRef = useRef(0)
  currentIndexRef.current = currentIndex
  const channelRef = useRef<RoamChannelId>('personal')
  channelRef.current = channelId
  const activeNavRef = useRef(activeNavId)
  activeNavRef.current = activeNavId
  const pageHeightRef = useRef(pageHeight)
  pageHeightRef.current = pageHeight

  const roundRef = useRef(0)
  const seenRef = useRef<Set<string>>(new Set())
  const feedbackRef = useRef(createRoamFeedbackState())
  const recentLikedRef = useRef<LX.Music.MusicInfoOnline | null>(null)
  const loadingMoreRef = useRef(false)
  const requestTokenRef = useRef(0)
  const cardEnteredAtRef = useRef(Date.now())
  const roamOwnsPlaybackRef = useRef(false)

  // Sync status bar to crisp light-content (both RNN native screen option and RNStatusBar)
  const applyRoamStatusBar = useCallback(() => {
    const homeId = commonState.componentIds.find((item) => item.name === COMPONENT_IDS.home)?.id
    setScreenStatusBarStyle(homeId, 'light')
    RNStatusBar.setBarStyle('light-content', true)
    const raf = requestAnimationFrame(() => {
      if (activeNavRef.current === 'nav_roam' && commonState.componentIds.length <= 1) {
        RNStatusBar.setBarStyle('light-content', true)
      }
    })
    const timer = setTimeout(() => {
      if (activeNavRef.current === 'nav_roam' && commonState.componentIds.length <= 1) {
        RNStatusBar.setBarStyle('light-content', true)
      }
    }, 360)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (activeNavId !== 'nav_roam') return
    return applyRoamStatusBar()
  }, [activeNavId, applyRoamStatusBar])

  useEffect(() => {
    let cleanup: (() => void) | undefined
    const handleComponentIdsUpdated = (ids: typeof commonState.componentIds) => {
      if (ids.length === 1 && activeNavRef.current === 'nav_roam') {
        cleanup?.()
        cleanup = applyRoamStatusBar()
      }
    }
    global.state_event.on('componentIdsUpdated', handleComponentIdsUpdated)
    return () => {
      cleanup?.()
      global.state_event.off('componentIdsUpdated', handleComponentIdsUpdated)
    }
  }, [applyRoamStatusBar])

  // Track loved track IDs from LIST_IDS.LOVE
  const syncLovedSet = useCallback(() => {
    const list = getListMusicSync(LIST_IDS.LOVE)
    setLovedIds(new Set(list.map((m) => m.id)))
  }, [])

  useEffect(() => {
    syncLovedSet()
    global.app_event.on('myListMusicUpdate', syncLovedSet)
    return () => {
      global.app_event.off('myListMusicUpdate', syncLovedSet)
    }
  }, [syncLovedSet])

  const playRoamIndex = useCallback(async (list: RoamTrackItem[], index: number, chId: RoamChannelId) => {
    const target = list[index]
    if (!target) return
    roamOwnsPlaybackRef.current = true
    const musicList = list.map((entry) => entry.musicInfo)
    await playOnlineList(`roam_${chId}`, musicList, index)
    prefetchRoamTrackUrl(list[index + 1]?.musicInfo)
  }, [])

  const loadInitialChannel = useCallback(
    async (targetChannel: RoamChannelId, { forcePlay }: { forcePlay: boolean }) => {
      const token = ++requestTokenRef.current
      setLoading(true)
      setErrorMsg('')
      roundRef.current = 0
      seenRef.current = new Set()
      loadingMoreRef.current = false

      try {
        const batch = await fetchRoamBatch({
          channelId: targetChannel,
          round: 0,
          seenSignatures: seenRef.current,
          feedback: feedbackRef.current,
          recentLikedTrack: recentLikedRef.current,
          limit: 16,
        })
        if (token !== requestTokenRef.current) return
        for (const t of batch) seenRef.current.add(t.signature)
        roundRef.current = 1
        setItems(batch)
        setCurrentIndex(0)
        cardEnteredAtRef.current = Date.now()
        requestAnimationFrame(() => {
          listRef.current?.scrollToOffset({ offset: 0, animated: false })
        })

        if (!batch.length) {
          setErrorMsg('暂时没有拉取到推荐歌曲，点击重试或切换频道')
          return
        }

        // Auto-play on initial open ONLY if user isn't already listening to another song,
        // or when user explicitly switched channel / tapped refresh.
        if (forcePlay || !playerState.isPlay) {
          void playRoamIndex(batch, 0, targetChannel)
        } else {
          prefetchRoamTrackUrl(batch[0]?.musicInfo)
          prefetchRoamTrackUrl(batch[1]?.musicInfo)
        }
      } catch {
        if (token !== requestTokenRef.current) return
        setErrorMsg('漫游推荐加载失败，请检查网络后重试')
      } finally {
        if (token === requestTokenRef.current) {
          setLoading(false)
        }
      }
    },
    [playRoamIndex]
  )

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return
    const targetChannel = channelRef.current
    const token = requestTokenRef.current
    loadingMoreRef.current = true
    setLoadingMore(true)

    try {
      const lastItem = itemsRef.current[itemsRef.current.length - 1]
      const batch = await fetchRoamBatch({
        channelId: targetChannel,
        round: roundRef.current,
        seenSignatures: seenRef.current,
        feedback: feedbackRef.current,
        lastArtist: lastItem ? extractPrimaryArtist(lastItem.musicInfo.singer) : '',
        recentLikedTrack: recentLikedRef.current,
        limit: 14,
      })
      if (token !== requestTokenRef.current) return
      roundRef.current += 1
      if (!batch.length) return
      for (const t of batch) seenRef.current.add(t.signature)
      const merged = [...itemsRef.current, ...batch]
      setItems(merged)
      if (roamOwnsPlaybackRef.current) {
        void overwriteListMusics(
          LIST_IDS.TEMP,
          merged.map((entry) => entry.musicInfo)
        ).catch(() => {})
      }
    } finally {
      loadingMoreRef.current = false
      if (token === requestTokenRef.current) setLoadingMore(false)
    }
  }, [])

  // Load once when Roam mounts
  useEffect(() => {
    void loadInitialChannel('personal', { forcePlay: false })
  }, [loadInitialChannel])

  // Follow auto-advance when current roam track finishes playing naturally
  useEffect(() => {
    const handleTrackChanged = (info: typeof playerState.musicInfo) => {
      if (activeNavRef.current !== 'nav_roam') return
      if (!roamOwnsPlaybackRef.current || !info?.id) return
      const curList = itemsRef.current
      const matchIdx = curList.findIndex((t) => t.musicInfo.id === info.id)
      if (matchIdx >= 0 && matchIdx !== currentIndexRef.current) {
        setCurrentIndex(matchIdx)
        cardEnteredAtRef.current = Date.now()
        listRef.current?.scrollToOffset({
          offset: matchIdx * pageHeightRef.current,
          animated: true,
        })
        prefetchRoamTrackUrl(curList[matchIdx + 1]?.musicInfo)
        if (matchIdx >= curList.length - 4) void loadMore()
      }
    }
    global.state_event.on('playerMusicInfoChanged', handleTrackChanged)
    return () => {
      global.state_event.off('playerMusicInfoChanged', handleTrackChanged)
    }
  }, [loadMore])

  const commitPageIndex = useCallback(
    (nextIndex: number) => {
      const prevIndex = currentIndexRef.current
      const curList = itemsRef.current
      if (nextIndex < 0 || nextIndex >= curList.length || nextIndex === prevIndex) return

      const prevItem = curList[prevIndex]
      const dwellMs = Date.now() - cardEnteredAtRef.current
      if (prevItem && nextIndex > prevIndex) {
        if (dwellMs < QUICK_SKIP_MS) {
          recordRoamSkipFeedback(feedbackRef.current, prevItem.musicInfo.singer, 0.8)
        } else if (dwellMs >= POSITIVE_LISTEN_MS) {
          recordRoamLikeFeedback(feedbackRef.current, prevItem.musicInfo.singer)
        }
      }

      setCurrentIndex(nextIndex)
      cardEnteredAtRef.current = Date.now()
      void playRoamIndex(curList, nextIndex, channelRef.current)

      if (nextIndex >= curList.length - 4) {
        void loadMore()
      }
    },
    [playRoamIndex, loadMore]
  )

  const handleMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const h = pageHeightRef.current
      if (h <= 0) return
      const nextIndex = Math.round(event.nativeEvent.contentOffset.y / h)
      commitPageIndex(nextIndex)
    },
    [commitPageIndex]
  )

  const handleSelectChannel = useCallback(
    (nextChannel: RoamChannelId) => {
      if (nextChannel === channelRef.current) return
      if (nextChannel === 'qq_guess' && !hasQQAuthCookie((settingState.setting['common.tx_cookie'] || '').trim())) {
        toast('未登录 QQ 音乐，当前展示 QQ 精选推荐')
      } else if (nextChannel === 'wy_fm' && !hasWyAuthCookie((settingState.setting['common.wy_cookie'] || '').trim())) {
        toast('未登录网易云音乐，当前展示网易云精选推荐')
      }
      setChannelId(nextChannel)
      void loadInitialChannel(nextChannel, { forcePlay: true })
    },
    [loadInitialChannel]
  )

  const handleRefreshChannel = useCallback(() => {
    toast('正在为你换一批好歌...')
    void loadInitialChannel(channelRef.current, { forcePlay: true })
  }, [loadInitialChannel])

  const ensureLoved = useCallback(
    async (item: RoamTrackItem, toggleIfAlreadyLoved: boolean) => {
      const musicInfo = item.musicInfo
      const alreadyLoved = lovedIds.has(musicInfo.id)
      if (alreadyLoved) {
        if (!toggleIfAlreadyLoved) return
        await removeListMusics(LIST_IDS.LOVE, [musicInfo.id])
        toast('已从「我喜欢」移除')
        return
      }
      await addListMusics(
        LIST_IDS.LOVE,
        [musicInfo],
        settingState.setting['list.addMusicLocationType']
      )
      recordRoamLikeFeedback(feedbackRef.current, musicInfo.singer)
      recentLikedRef.current = musicInfo
      toast('已收藏到「我喜欢」')
    },
    [lovedIds]
  )

  const handleSingleTap = useCallback(
    (item: RoamTrackItem, idx: number) => {
      if (playingMusic.id === item.musicInfo.id) {
        togglePlay()
      } else {
        void playRoamIndex(itemsRef.current, idx, channelRef.current)
      }
    },
    [playingMusic.id, playRoamIndex]
  )

  const handleDislike = useCallback(
    (item: RoamTrackItem, idx: number) => {
      dislikeRoamTrack(item.musicInfo)
      recordRoamSkipFeedback(feedbackRef.current, item.musicInfo.singer, 2)
      toast('已减少此类推荐')
      const curList = itemsRef.current
      const nextIdx = idx + 1
      if (nextIdx < curList.length) {
        listRef.current?.scrollToOffset({
          offset: nextIdx * pageHeightRef.current,
          animated: true,
        })
        commitPageIndex(nextIdx)
      } else {
        void loadMore().then(() => {
          const updated = itemsRef.current
          if (nextIdx < updated.length) {
            listRef.current?.scrollToOffset({
              offset: nextIdx * pageHeightRef.current,
              animated: true,
            })
            commitPageIndex(nextIdx)
          }
        })
      }
    },
    [commitPageIndex, loadMore]
  )

  const handleOpenDetail = useCallback(
    (item: RoamTrackItem, idx: number) => {
      if (commonState.componentIds.some((c) => c.name === COMPONENT_IDS.playDetail)) return
      if (playingMusic.id !== item.musicInfo.id) {
        void playRoamIndex(itemsRef.current, idx, channelRef.current)
      }
      const topId = commonState.componentIds[commonState.componentIds.length - 1]?.id
      if (topId) navigations.pushPlayDetailScreen(topId)
    },
    [playingMusic.id, playRoamIndex]
  )

  const handleOpenComment = useCallback(
    (item: RoamTrackItem, idx: number) => {
      if (commonState.componentIds.some((c) => c.name === COMPONENT_IDS.comment)) return
      if (playingMusic.id !== item.musicInfo.id) {
        void playRoamIndex(itemsRef.current, idx, channelRef.current)
      }
      const topId = commonState.componentIds[commonState.componentIds.length - 1]?.id
      if (topId) navigations.pushCommentScreen(topId, item.musicInfo)
    },
    [playingMusic.id, playRoamIndex]
  )

  const getItemLayout = useCallback(
    (_data: ArrayLike<RoamTrackItem> | null | undefined, index: number) => ({
      length: pageHeight,
      offset: pageHeight * index,
      index,
    }),
    [pageHeight]
  )

  const renderCard = useCallback(
    ({ item, index }: { item: RoamTrackItem; index: number }) => (
      <RoamCard
        item={item}
        pageHeight={pageHeight}
        isCurrentCard={index === currentIndex && activeNavId === 'nav_roam'}
        isBoundPlayingTrack={playingMusic.id === item.musicInfo.id}
        isPlaying={isPlaying}
        isLoved={lovedIds.has(item.musicInfo.id)}
        topInset={statusbarHeight}
        onSingleTap={() => handleSingleTap(item, index)}
        onDoubleTapLike={() => void ensureLoved(item, false)}
        onToggleLove={() => void ensureLoved(item, true)}
        onAddToPlaylist={() =>
          addModalRef.current?.show({
            musicInfo: item.musicInfo,
            listId: `roam_${channelId}`,
            isMove: false,
          })
        }
        onOpenComment={() => handleOpenComment(item, index)}
        onDislike={() => handleDislike(item, index)}
        onOpenDetail={() => handleOpenDetail(item, index)}
      />
    ),
    [
      pageHeight,
      currentIndex,
      activeNavId,
      playingMusic.id,
      isPlaying,
      lovedIds,
      statusbarHeight,
      channelId,
      handleSingleTap,
      ensureLoved,
      handleOpenComment,
      handleDislike,
      handleOpenDetail,
    ]
  )

  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height)
        if (h > 200 && Math.abs(h - pageHeightRef.current) > 2) {
          pageHeightRef.current = h
          setPageHeight(h)
          if (currentIndexRef.current > 0) {
            requestAnimationFrame(() => {
              listRef.current?.scrollToOffset({
                offset: currentIndexRef.current * h,
                animated: false,
              })
            })
          }
        }
      }}
    >
      {loading && items.length === 0 ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color="#FF5C82" />
          <Text size={14} color="rgba(255,255,255,0.85)" style={{ marginTop: 14, fontWeight: '600' }}>
            正在为你调配漫游旋律...
          </Text>
          <Text size={11.5} color="rgba(255,255,255,0.48)" style={{ marginTop: 4 }}>
            {ROAM_CHANNELS.find((ch) => ch.id === channelId)?.subtitle}
          </Text>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.centerState}>
          <Text size={15} color="rgba(255,255,255,0.88)" style={{ fontWeight: '600', textAlign: 'center' }}>
            {errorMsg || '暂无可漫游的歌曲'}
          </Text>
          <TouchableOpacity
            activeOpacity={0.82}
            onPress={() => void loadInitialChannel(channelId, { forcePlay: true })}
            style={styles.retryBtn}
          >
            <Text size={13} color="#FFFFFF" style={{ fontWeight: '700' }}>
              重新加载
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderCard}
          getItemLayout={getItemLayout}
          pagingEnabled
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          windowSize={5}
          onMomentumScrollEnd={handleMomentumEnd}
          onEndReached={() => {
            if (itemsRef.current.length > 0) void loadMore()
          }}
          onEndReachedThreshold={0.4}
          style={styles.pager}
        />
      )}

      {/* Floating top channel selector bar */}
      <View style={[styles.topOverlay, { paddingTop: statusbarHeight + 8 }]} pointerEvents="box-none">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.channelScroll}
          style={{ flex: 1 }}
        >
          {ROAM_CHANNELS.map((ch) => {
            const selected = ch.id === channelId
            return (
              <TouchableOpacity
                key={ch.id}
                activeOpacity={0.8}
                accessibilityRole="tab"
                accessibilityLabel={ch.label}
                accessibilityState={{ selected }}
                onPress={() => handleSelectChannel(ch.id)}
                style={[styles.channelPill, selected && styles.channelPillActive]}
              >
                <Text
                  size={13}
                  color={selected ? '#FFFFFF' : 'rgba(255,255,255,0.68)'}
                  style={{ fontWeight: selected ? '700' : '500' }}
                >
                  {ch.label}
                </Text>
                {selected ? <View style={styles.channelDot} /> : null}
              </TouchableOpacity>
            )
          })}
        </ScrollView>

        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="换一批漫游歌曲"
          onPress={handleRefreshChannel}
          style={styles.refreshBtn}
        >
          {loadingMore ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <SvgIcon name="refresh" rawSize={18} color="rgba(255,255,255,0.9)" />
          )}
        </TouchableOpacity>
      </View>

      <MusicAddModal ref={addModalRef} />
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0C0D14',
    position: 'relative',
  },
  pager: {
    flex: 1,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  retryBtn: {
    marginTop: 18,
    paddingHorizontal: 22,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FF4D6D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 12,
    gap: 8,
  },
  channelScroll: {
    alignItems: 'center',
    gap: 4,
    paddingRight: 8,
  },
  channelPill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelPillActive: {
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  channelDot: {
    width: 14,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: '#FF5C82',
    marginTop: 3,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
