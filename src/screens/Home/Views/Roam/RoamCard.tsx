import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Animated,
  Image as RNImage,
  Pressable,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useLrcPlay, useLrcSet } from '@/plugins/lyric'
import { useStatusText } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import type { RoamTrackItem } from '@/core/roam/engine'
import RoamProgressBar from './RoamProgressBar'

const SOURCE_LABELS: Record<string, string> = {
  tx: 'QQ音乐',
  wy: '网易云',
  kw: '酷我',
  kg: '酷狗',
  mg: '咪咕',
  bili: 'B站',
}

interface RoamCardProps {
  item: RoamTrackItem
  pageHeight: number
  isCurrentCard: boolean
  isBoundPlayingTrack: boolean
  isPlaying: boolean
  isLoved: boolean
  topInset: number
  onSingleTap: () => void
  onDoubleTapLike: () => void
  onToggleLove: () => void
  onAddToPlaylist: () => void
  onOpenComment: () => void
  onDislike: () => void
  onOpenDetail: () => void
}

const LiveLyricsBlock = memo(({
  isBound,
  onPress,
}: {
  isBound: boolean
  onPress: () => void
}) => {
  const { line: activeLine } = useLrcPlay()
  const lyricLines = useLrcSet()

  const slice = useMemo(() => {
    if (!isBound || !lyricLines.length) return null
    const idx = Math.max(0, Math.min(lyricLines.length - 1, activeLine < 0 ? 0 : activeLine))
    return {
      prev: idx > 0 ? lyricLines[idx - 1]?.text ?? '' : '',
      current: lyricLines[idx]?.text ?? '',
      translation: lyricLines[idx]?.extendedLyrics?.[0] ?? '',
      next: idx + 1 < lyricLines.length ? lyricLines[idx + 1]?.text ?? '' : '',
    }
  }, [isBound, lyricLines, activeLine])

  if (!slice || !slice.current) {
    return (
      <TouchableOpacity activeOpacity={0.75} onPress={onPress} style={styles.lyricBox}>
        <Text size={13} color="rgba(255,255,255,0.52)" numberOfLines={1}>
          {isBound ? '纯音乐或歌词加载中 · 轻触查看详情' : '上滑发现下一首心动旋律'}
        </Text>
      </TouchableOpacity>
    )
  }

  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={styles.lyricBox}>
      {slice.prev ? (
        <Text size={13} color="rgba(255,255,255,0.38)" numberOfLines={1} style={styles.lyricSubLine}>
          {slice.prev}
        </Text>
      ) : null}
      <Text size={18} color="#FFFFFF" numberOfLines={2} style={styles.lyricMainLine}>
        {slice.current}
      </Text>
      {slice.translation ? (
        <Text size={12.5} color="rgba(255,255,255,0.72)" numberOfLines={1} style={styles.lyricTransLine}>
          {slice.translation}
        </Text>
      ) : null}
      {slice.next ? (
        <Text size={13.5} color="rgba(255,255,255,0.56)" numberOfLines={1} style={styles.lyricSubLine}>
          {slice.next}
        </Text>
      ) : null}
    </TouchableOpacity>
  )
})

export default memo(({
  item,
  pageHeight,
  isCurrentCard,
  isBoundPlayingTrack,
  isPlaying,
  isLoved,
  topInset,
  onSingleTap,
  onDoubleTapLike,
  onToggleLove,
  onAddToPlaylist,
  onOpenComment,
  onDislike,
  onOpenDetail,
}: RoamCardProps) => {
  const { width: winWidth } = useWindowSize()
  const statusText = useStatusText()
  const picUrl = item.musicInfo.meta?.picUrl || ''
  const hasBackdrop = /^https?:\/\//i.test(picUrl)

  const coverSize = useMemo(
    () => Math.round(Math.min(winWidth * 0.66, Math.max(240, pageHeight) * 0.34, 276)),
    [winWidth, pageHeight]
  )

  const isActuallyPlaying = isBoundPlayingTrack && isPlaying

  // Subtle cover breathing scale when playing vs paused
  const coverScale = useRef(new Animated.Value(isActuallyPlaying ? 1 : 0.94)).current
  useEffect(() => {
    Animated.spring(coverScale, {
      toValue: isActuallyPlaying ? 1 : 0.94,
      friction: 8,
      tension: 55,
      useNativeDriver: true,
    }).start()
  }, [isActuallyPlaying, coverScale])

  // Love button spring pulse
  const loveScale = useRef(new Animated.Value(1)).current
  const pulseLove = useCallback(() => {
    loveScale.setValue(0.75)
    Animated.spring(loveScale, {
      toValue: 1,
      friction: 4,
      tension: 120,
      useNativeDriver: true,
    }).start()
  }, [loveScale])

  // Double-tap burst heart overlay
  const burstScale = useRef(new Animated.Value(0.4)).current
  const burstOpacity = useRef(new Animated.Value(0)).current
  const burstY = useRef(new Animated.Value(0)).current
  const triggerHeartBurst = useCallback(() => {
    burstScale.setValue(0.45)
    burstOpacity.setValue(1)
    burstY.setValue(0)
    Animated.parallel([
      Animated.spring(burstScale, {
        toValue: 1.25,
        friction: 5,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.timing(burstY, {
        toValue: -36,
        duration: 680,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(240),
        Animated.timing(burstOpacity, {
          toValue: 0,
          duration: 420,
          useNativeDriver: true,
        }),
      ]),
    ]).start()
  }, [burstScale, burstOpacity, burstY])

  // Distinguish single-tap (play/pause) vs double-tap (like burst)
  const lastTapRef = useRef(0)
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
    }
  }, [])

  const handleStagePress = useCallback(() => {
    const now = Date.now()
    if (now - lastTapRef.current < 260) {
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current)
        tapTimerRef.current = null
      }
      lastTapRef.current = 0
      triggerHeartBurst()
      pulseLove()
      onDoubleTapLike()
      return
    }
    lastTapRef.current = now
    tapTimerRef.current = setTimeout(() => {
      tapTimerRef.current = null
      onSingleTap()
    }, 230)
  }, [onSingleTap, onDoubleTapLike, triggerHeartBurst, pulseLove])

  const handleLovePress = useCallback(() => {
    pulseLove()
    onToggleLove()
  }, [pulseLove, onToggleLove])

  const sourceLabel = SOURCE_LABELS[item.musicInfo.source] || item.musicInfo.source.toUpperCase()
  const showBufferingHint = isBoundPlayingTrack && !!statusText && !isPlaying && statusText !== '暂停播放'

  return (
    <View style={[styles.page, { width: winWidth, height: pageHeight }]}>
      {/* Full-bleed atmospheric blurred album art background */}
      {hasBackdrop ? (
        <RNImage
          source={{ uri: picUrl }}
          blurRadius={46}
          resizeMode="cover"
          style={[StyleSheet.absoluteFill, styles.backdropImg]}
        />
      ) : null}

      {/* Smooth multi-stop dark vignette gradient for crisp readability */}
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none" viewBox="0 0 100 100" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="roamVignette" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#090A10" stopOpacity="0.72" />
            <Stop offset="26%" stopColor="#0D0F18" stopOpacity="0.34" />
            <Stop offset="56%" stopColor="#0B0C14" stopOpacity="0.52" />
            <Stop offset="100%" stopColor="#090A0F" stopOpacity="0.94" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#roamVignette)" />
      </Svg>

      {/* Main interactive stage (tap = play/pause, double-tap = heart burst) */}
      <Pressable onPress={handleStagePress} style={[styles.stage, { paddingTop: topInset + 56 }]}>
          {/* Center HD album artwork */}
          <View style={styles.coverStage}>
            <Animated.View
              style={[
                styles.coverFrame,
                {
                  width: coverSize,
                  height: coverSize,
                  transform: [{ scale: coverScale }],
                },
              ]}
            >
              {hasBackdrop ? (
                <Image
                  url={picUrl}
                  style={{ width: coverSize, height: coverSize, borderRadius: 22 }}
                />
              ) : (
                <View style={styles.darkCoverFallback}>
                  <SvgIcon name="album-disc" rawSize={Math.round(coverSize * 0.36)} color="rgba(255,255,255,0.22)" />
                </View>
              )}
              {!isActuallyPlaying ? (
                <View style={styles.pauseOverlay} pointerEvents="none">
                  <View style={styles.playBadge}>
                    <Icon name="play" rawSize={26} color="#FFFFFF" style={{ marginLeft: 3 }} />
                  </View>
                </View>
              ) : null}
            </Animated.View>

            {/* Double-tap heart burst animation */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.heartBurst,
                {
                  opacity: burstOpacity,
                  transform: [{ translateY: burstY }, { scale: burstScale }],
                },
              ]}
            >
              <SvgIcon name="heart-fill" rawSize={74} color="#FF4D6D" />
            </Animated.View>
          </View>

          {/* Center-bottom synchronized live lyrics (Soda Music style) */}
          <View style={styles.lyricStage}>
            <LiveLyricsBlock isBound={isBoundPlayingTrack} onPress={onOpenDetail} />
          </View>

          {/* Bottom-left track metadata (padded right to clear action rail) */}
          <View style={styles.bottomInfo}>
            <View style={styles.badgeRow}>
              <View style={styles.reasonPill}>
                <SvgIcon name="sparkles" rawSize={11} color="#FF7A96" />
                <Text size={11} color="rgba(255,255,255,0.92)" style={{ fontWeight: '600' }}>
                  {item.sourceTag}
                </Text>
              </View>
              <View style={styles.sourcePill}>
                <Text size={10} color="rgba(255,255,255,0.75)" style={{ fontWeight: '600' }}>
                  {sourceLabel}
                </Text>
              </View>
              {showBufferingHint ? (
                <Text size={10.5} color="rgba(255,255,255,0.62)" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {statusText}
                </Text>
              ) : null}
            </View>

            <TouchableOpacity activeOpacity={0.8} onPress={onOpenDetail} style={{ gap: 4 }}>
              <Text size={20} color="#FFFFFF" numberOfLines={1} style={styles.songTitle}>
                {item.musicInfo.name}
              </Text>
              <Text size={13} color="rgba(255,255,255,0.76)" numberOfLines={1}>
                {item.musicInfo.singer}
                {item.musicInfo.meta?.albumName ? ` · ${item.musicInfo.meta.albumName}` : ''}
              </Text>
            </TouchableOpacity>
          </View>
      </Pressable>

      {/* Right vertical one-hand action rail (Soda Music / Douyin thumb zone) */}
      <View style={styles.actionRail} pointerEvents="box-none">
        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel={isLoved ? '取消收藏' : '收藏到我喜欢'}
          onPress={handleLovePress}
          style={styles.railBtn}
        >
          <Animated.View style={[styles.railCircle, { transform: [{ scale: loveScale }] }]}>
            <SvgIcon
              name={isLoved ? 'heart-fill' : 'heart-outline'}
              rawSize={25}
              color={isLoved ? '#FF4D6D' : '#FFFFFF'}
            />
          </Animated.View>
          <Text size={10.5} color="rgba(255,255,255,0.88)" style={styles.railLabel}>
            {isLoved ? '已收藏' : '喜欢'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="加入歌单"
          onPress={onAddToPlaylist}
          style={styles.railBtn}
        >
          <View style={styles.railCircle}>
            <Icon name="add-music" rawSize={23} color="#FFFFFF" />
          </View>
          <Text size={10.5} color="rgba(255,255,255,0.88)" style={styles.railLabel}>
            歌单
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="查看评论"
          onPress={onOpenComment}
          style={styles.railBtn}
        >
          <View style={styles.railCircle}>
            <Icon name="comment" rawSize={22} color="#FFFFFF" />
          </View>
          <Text size={10.5} color="rgba(255,255,255,0.88)" style={styles.railLabel}>
            评论
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="不感兴趣并跳过"
          onPress={onDislike}
          style={styles.railBtn}
        >
          <View style={styles.railCircle}>
            <SvgIcon name="dislike" rawSize={22} color="rgba(255,255,255,0.9)" />
          </View>
          <Text size={10.5} color="rgba(255,255,255,0.88)" style={styles.railLabel}>
            不推
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityLabel="打开完整播放页"
          onPress={onOpenDetail}
          style={styles.railBtn}
        >
          <View style={styles.railCircle}>
            <SvgIcon name="album-disc" rawSize={22} color="#FFFFFF" />
          </View>
          <Text size={10.5} color="rgba(255,255,255,0.88)" style={styles.railLabel}>
            详情
          </Text>
        </TouchableOpacity>
      </View>

      {/* Bottom sleek interactive progress bar */}
      <View style={styles.progressDock}>
        <RoamProgressBar active={isCurrentCard && isBoundPlayingTrack} />
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: '#0C0D14',
    position: 'relative',
    overflow: 'hidden',
  },
  backdropImg: {
    opacity: 0.72,
    transform: [{ scale: 1.25 }],
  },
  stage: {
    flex: 1,
    paddingBottom: 46,
    justifyContent: 'space-between',
  },
  coverStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
  },
  coverFrame: {
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: '#191B26',
    shadowColor: '#000000',
    shadowOpacity: 0.45,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  darkCoverFallback: {
    flex: 1,
    backgroundColor: '#191B26',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pauseOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(14,16,24,0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.26)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heartBurst: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lyricStage: {
    paddingLeft: 20,
    paddingRight: 78,
    minHeight: 102,
    justifyContent: 'center',
  },
  lyricBox: {
    gap: 5,
    paddingVertical: 6,
  },
  lyricMainLine: {
    fontWeight: '700',
    lineHeight: 26,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  lyricTransLine: {
    lineHeight: 18,
  },
  lyricSubLine: {
    lineHeight: 19,
  },
  bottomInfo: {
    paddingLeft: 20,
    paddingRight: 78,
    paddingBottom: 8,
    gap: 8,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  reasonPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  sourcePill: {
    paddingHorizontal: 7,
    paddingVertical: 3.5,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  songTitle: {
    fontWeight: '700',
    letterSpacing: 0.2,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  actionRail: {
    position: 'absolute',
    right: 10,
    bottom: 62,
    alignItems: 'center',
    gap: 14,
  },
  railBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 48,
    gap: 3,
  },
  railCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(15,17,26,0.42)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  railLabel: {
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  progressDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
})
