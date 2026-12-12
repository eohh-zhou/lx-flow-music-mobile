import { memo, useCallback, useRef, useState } from 'react'
import { PanResponder, StyleSheet, View } from 'react-native'
import Text from '@/components/common/Text'
import { useProgress } from '@/store/player/hook'

const formatSec = (sec: number): string => {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default memo(({ active }: { active: boolean }) => {
  const { progress, maxPlayTime, nowPlayTimeStr, maxPlayTimeStr } = useProgress(active)
  const [dragging, setDragging] = useState(false)
  const [dragRatio, setDragRatio] = useState(0)
  const trackWidthRef = useRef(1)
  const grantXRef = useRef(0)
  const maxPlayTimeRef = useRef(maxPlayTime)
  maxPlayTimeRef.current = maxPlayTime
  const dragRatioRef = useRef(0)

  const clamp = (val: number) => Math.max(0, Math.min(1, val))

  const updateByX = useCallback((x: number) => {
    const ratio = clamp(x / Math.max(1, trackWidthRef.current))
    dragRatioRef.current = ratio
    setDragRatio(ratio)
  }, [])

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        setDragging(true)
        grantXRef.current = evt.nativeEvent.locationX
        updateByX(grantXRef.current)
      },
      onPanResponderMove: (_, g) => {
        updateByX(grantXRef.current + g.dx)
      },
      onPanResponderRelease: () => {
        setDragging(false)
        if (maxPlayTimeRef.current > 0) {
          global.app_event.setProgress(dragRatioRef.current * maxPlayTimeRef.current)
        }
      },
      onPanResponderTerminate: () => {
        setDragging(false)
      },
    })
  ).current

  const ratio = active ? clamp(dragging ? dragRatio : progress || 0) : 0
  const percent: `${number}%` = `${(ratio * 100).toFixed(2)}%` as `${number}%`
  const currentTimeText = dragging ? formatSec(ratio * maxPlayTime) : (active ? nowPlayTimeStr : '00:00')
  const totalTimeText = active && maxPlayTime > 0 ? maxPlayTimeStr : '--:--'

  return (
    <View style={styles.wrap}>
      {dragging ? (
        <View style={styles.timePreviewRow}>
          <Text size={12} color="#FFFFFF" style={styles.timeBadgeText}>
            {currentTimeText}
          </Text>
          <Text size={11} color="rgba(255,255,255,0.55)" style={styles.timeBadgeText}>
            / {totalTimeText}
          </Text>
        </View>
      ) : null}

      <View
        style={styles.touchArea}
        pointerEvents="box-only"
        onLayout={(e) => {
          trackWidthRef.current = Math.max(1, e.nativeEvent.layout.width)
        }}
        {...panResponder.panHandlers}
      >
        <View pointerEvents="none" style={[styles.trackBg, dragging && styles.trackBgActive]}>
          <View style={[styles.trackFill, { width: percent }]} />
          <View
            style={[
              styles.thumb,
              dragging && styles.thumbActive,
              { left: percent },
            ]}
          />
        </View>
      </View>

      <View style={styles.metaRow}>
        <Text size={10} color="rgba(255,255,255,0.52)" style={styles.timeText}>
          {currentTimeText}
        </Text>
        <Text size={10} color="rgba(255,255,255,0.52)" style={styles.timeText}>
          {totalTimeText}
        </Text>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    paddingHorizontal: 18,
    paddingBottom: 6,
  },
  timePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginBottom: 4,
  },
  timeBadgeText: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  touchArea: {
    width: '100%',
    height: 24,
    justifyContent: 'center',
  },
  trackBg: {
    width: '100%',
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    position: 'relative',
    justifyContent: 'center',
  },
  trackBgActive: {
    height: 4.5,
    backgroundColor: 'rgba(255,255,255,0.32)',
  },
  trackFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  thumb: {
    position: 'absolute',
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginLeft: -3.5,
    backgroundColor: '#FFFFFF',
    opacity: 0.9,
  },
  thumbActive: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    marginLeft: -6.5,
    opacity: 1,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -2,
  },
  timeText: {
    fontVariant: ['tabular-nums'],
  },
})
