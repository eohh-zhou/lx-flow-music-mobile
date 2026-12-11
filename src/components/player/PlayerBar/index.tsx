import { memo, useRef, useMemo } from 'react'
import { View, TouchableOpacity, PanResponder, StyleSheet } from 'react-native'
import { useKeyboard } from '@/utils/hooks'
import Pic from './components/Pic'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'
import { useSettingValue } from '@/store/setting/hook'
import FlowIcon from '@/components/common/FlowIcon'
import Text from '@/components/common/Text'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { playNext, playPrev } from '@/core/player/player'
import PlayerPlaylist, { type PlayerPlaylistType } from '@/components/player/PlayerPlaylist'
import MiniProgressBar from './components/MiniProgressBar'
import { setNavActiveId } from '@/core/common'
import { useFlowColors } from '@/theme/flow'

export default memo(({ isHome = false }: { componentId?: string; isHome?: boolean }) => {
  const { keyboardShown } = useKeyboard()
  const c = useFlowColors()
  const music = usePlayerMusicInfo()
  const playlist = useRef<PlayerPlaylistType>(null)
  const classic = useSettingValue('player.isOldPlayerStyle')
  const left = useSettingValue('player.floatingPlayerLeftMargin')
  const bottom = useSettingValue('player.floatingPlayerBottomMargin')
  const radius = useSettingValue('theme.bottomPlayerBgRadius')
  const opacity = useSettingValue('theme.bottomPlayerBgOpacity')
  const swipe = useSettingValue('player.isSwipeToShowPlaylist')
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => {
      const verticalUp = swipe && dy < -18 && Math.abs(dy) > Math.abs(dx) * 1.5
      const horizontalTrack = !!music.id && Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.5
      return verticalUp || horizontalTrack
    },
    onPanResponderRelease: (_, { dx, dy }) => {
      if (swipe && dy < -50 && Math.abs(dy) > Math.abs(dx)) {
        playlist.current?.show()
        return
      }
      if (music.id && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        if (dx < 0) void playNext()
        else void playPrev()
      }
    },
  }), [swipe, music.id])
  const open = () => {
    if (!music.id) { setNavActiveId('nav_search'); return }
    navigations.pushPlayDetailScreen(commonState.componentIds[commonState.componentIds.length - 1].id)
  }
  const barBg = c.dark ? c.surface : '#FFFFFF'
  return <>
    {!keyboardShown && <View {...pan.panHandlers} style={[styles.bar, { marginHorizontal: classic ? 0 : Math.max(0, Math.min(48, left)), marginBottom: classic ? 0 : Math.max(0, Math.min(48, bottom)), borderRadius: classic ? 0 : radius, borderColor: c.line, elevation: classic ? 0 : 2, shadowColor: '#1F1B2E', shadowOpacity: classic ? 0 : 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } }]}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: barBg, opacity: classic ? 1 : opacity / 100 }]} />
      <MiniProgressBar />
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={music.id ? `打开播放器：${music.name}` : '搜索并播放音乐'} onPress={open} style={styles.track}>
        <View pointerEvents="none"><Pic isHome={isHome} /></View>
        <View style={{ flex: 1, gap: 2, justifyContent: 'center' }}>
          <Text size={13.5} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>{music.id ? music.name : '还没有播放音乐'}</Text>
          {music.id ? <View style={{ height: 17, justifyContent: 'center' }}><PlayInfo isHome={isHome} /></View> : <Text size={11} color={c.muted}>搜索或从为你推荐开始播放</Text>}
        </View>
      </TouchableOpacity>
      <ControlBtn />
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="播放队列" onPress={() => playlist.current?.show()} style={styles.button}>
        <FlowIcon name="svg:queue" size={20} color={c.text} />
      </TouchableOpacity>
    </View>}
    <PlayerPlaylist ref={playlist} />
  </>
})
const styles = StyleSheet.create({
  bar: { minHeight: 56, paddingLeft: 8, paddingRight: 4, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  track: { flex: 1, minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 10 },
  button: { minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
})
