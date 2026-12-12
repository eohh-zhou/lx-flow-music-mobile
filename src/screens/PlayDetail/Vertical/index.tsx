import { memo, useState, useRef, useMemo, useEffect, useCallback } from 'react'
import { View, AppState, TouchableOpacity, Image as RNImage, StyleSheet, PanResponder } from 'react-native'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
import { COMPONENT_IDS } from '@/config/constant'
import { pop } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'

import Header from './components/Header'
import MiniLyric from '../components/MiniLyric'
import Player from './Player'
import PagerView, { type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import Pic from './Pic'
import Lyric from './Lyric'
import PlayerPlaylist, { type PlayerPlaylistType } from '@/components/player/PlayerPlaylist'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'
import commonState, { type InitState as CommonState } from '@/store/common/state'
import { createStyle } from '@/utils/tools'

const LyricPage = ({ activeIndex }: { activeIndex: number }) => {
  const initedRef = useRef(false)
  const lyric = useMemo(() => <Lyric />, [])
  switch (activeIndex) {
    case 1:
      if (!initedRef.current) initedRef.current = true
      return lyric
    default:
      return initedRef.current ? lyric : null
  }
}

export default memo(({ componentId }: { componentId: string }) => {
  const c = useFlowColors()
  const resolvedMusic = usePlayerMusicInfo()
  const [pageIndex, setPageIndex] = useState(0)
  const pagerViewRef = useRef<PagerView>(null)
  const playlistRef = useRef<PlayerPlaylistType>(null)
  const showLyricRef = useRef(false)

  // 下拉关闭手势（绑定在顶部栏和封面页容器，避免干扰歌词页垂直滚动）
  const pullDownResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 20 && g.dy > Math.abs(g.dx) * 1.6,
        onPanResponderRelease: (_, g) => {
          if (g.dy > 75 || (g.dy > 45 && g.vy > 0.65)) {
            void pop(componentId)
          }
        },
      }),
    [componentId]
  )

  const onPageSelected = ({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
    setPageIndex(nativeEvent.position)
    showLyricRef.current = nativeEvent.position == 1
    if (showLyricRef.current) {
      screenkeepAwake()
    } else {
      screenUnkeepAwake()
    }
  }

  const handleSwitchToLyricPage = useCallback(() => {
    pagerViewRef.current?.setPage(1)
  }, [])

  const handleOpenQueue = useCallback(() => {
    playlistRef.current?.show()
  }, [])

  useEffect(() => {
    let appstateListener = AppState.addEventListener('change', (state) => {
      switch (state) {
        case 'active':
          if (showLyricRef.current && !commonState.componentIds.some((item) => item.name === COMPONENT_IDS.comment)) {
            screenkeepAwake()
          }
          break
        case 'background':
          screenUnkeepAwake()
          break
      }
    })

    const handleComponentIdsChange = (ids: CommonState['componentIds']) => {
      if (ids.some((item) => item.name === COMPONENT_IDS.comment) || !showLyricRef.current) screenUnkeepAwake()
      else if (AppState.currentState == 'active') screenkeepAwake()
    }

    global.state_event.on('componentIdsUpdated', handleComponentIdsChange)

    return () => {
      global.state_event.off('componentIdsUpdated', handleComponentIdsChange)
      appstateListener.remove()
      screenUnkeepAwake()
    }
  }, [])

  const hasCoverBackdrop = typeof resolvedMusic.pic === 'string' && /^(https?|file):\/\//i.test(resolvedMusic.pic)

  return (
    <View style={styles.root}>
      {hasCoverBackdrop ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <RNImage
            source={{ uri: resolvedMusic.pic! }}
            blurRadius={48}
            resizeMode="cover"
            style={[StyleSheet.absoluteFill, { opacity: c.dark ? 0.32 : 0.16, transform: [{ scale: 1.15 }] }]}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: c.dark ? 'rgba(9, 10, 14, 0.72)' : 'rgba(248, 249, 252, 0.80)' },
            ]}
          />
        </View>
      ) : null}

      <View {...pullDownResponder.panHandlers}>
        <Header compact={pageIndex === 1} />
        <View
          style={{
            alignSelf: 'center',
            flexDirection: 'row',
            borderRadius: 24,
            backgroundColor: c.glass,
            borderColor: c.glassLine,
            borderWidth: 0.5,
            padding: 4,
            marginTop: 2,
            marginBottom: pageIndex === 1 ? 4 : 8,
          }}
        >
          {['封面', '歌词'].map((title, index) => (
            <TouchableOpacity
              key={title}
              accessibilityRole="tab"
              accessibilityLabel={title}
              accessibilityState={{ selected: pageIndex === index }}
              onPress={() => pagerViewRef.current?.setPage(index)}
              style={{
                minHeight: 30,
                minWidth: 70,
                paddingHorizontal: 16,
                borderRadius: 18,
                justifyContent: 'center',
                alignItems: 'center',
                backgroundColor: pageIndex === index ? c.accent : 'transparent',
              }}
            >
              <Text
                size={13}
                color={pageIndex === index ? c.onAccent : c.muted}
                style={{ fontWeight: pageIndex === index ? '700' : '500' }}
              >
                {title}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.container}>
        <PagerView onPageSelected={onPageSelected} style={styles.pagerView} ref={pagerViewRef}>
          <View collapsable={false} {...pullDownResponder.panHandlers}>
            <View collapsable={false} style={styles.picPageContainer}>
              <Pic componentId={componentId} />
              <MiniLyric onPress={handleSwitchToLyricPage} style={styles.miniLyricContainer} />
            </View>
          </View>
          <View collapsable={false}>
            <LyricPage activeIndex={pageIndex} />
          </View>
        </PagerView>
        <Player componentId={componentId} compact={pageIndex === 1} onOpenQueue={handleOpenQueue} />
      </View>

      <PlayerPlaylist ref={playlistRef} />
    </View>
  )
})

const styles = createStyle({
  root: {
    flex: 1,
    position: 'relative',
  },
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  pagerView: {
    flex: 1,
  },
  picPageContainer: {
    flex: 1,
    justifyContent: 'center',
    position: 'relative',
  },
  miniLyricContainer: {
    paddingHorizontal: 24,
    paddingVertical: 6,
    alignItems: 'center',
    minHeight: 40,
  },
})
