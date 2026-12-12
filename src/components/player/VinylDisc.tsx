import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { Animated, Easing, StyleSheet, View } from 'react-native'
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg'
import Image from '@/components/common/Image'
import { useFlowColors } from '@/theme/flow'

interface VinylDiscProps {
  size: number
  picUrl?: string | number | null
  musicId?: string | null
  isPlaying: boolean
  spinEnabled: boolean
  nativeID?: string
  showOuterHalo?: boolean
  scaleWhenPaused?: number
}

const SPIN_DURATION_MS = 24000
const GROOVE_RADII = [69, 73.5, 78, 82.5, 87, 91.5, 95.2] as const

export default memo(({
  size,
  picUrl,
  musicId,
  isPlaying,
  spinEnabled,
  nativeID,
  showOuterHalo = true,
  scaleWhenPaused = 0.96,
}: VinylDiscProps) => {
  const c = useFlowColors()
  const spinValue = useRef(new Animated.Value(0)).current
  const scaleValue = useRef(new Animated.Value(isPlaying ? 1 : scaleWhenPaused)).current
  const animRef = useRef<Animated.CompositeAnimation | null>(null)
  const spinningRef = useRef(false)
  const prevMusicIdRef = useRef<string | null>(null)

  const shouldSpin = isPlaying && spinEnabled && Boolean(musicId)

  const startSpin = useCallback(() => {
    if (spinningRef.current) return
    spinningRef.current = true
    spinValue.stopAnimation((current) => {
      if (!spinningRef.current) return
      const normalized = current >= 1 ? 0 : current
      if (normalized !== current) spinValue.setValue(normalized)
      animRef.current = Animated.timing(spinValue, {
        toValue: 1,
        duration: Math.max(100, Math.round(SPIN_DURATION_MS * (1 - normalized))),
        easing: Easing.linear,
        useNativeDriver: true,
      })
      animRef.current.start(({ finished }) => {
        if (finished && spinningRef.current) {
          spinValue.setValue(0)
          spinningRef.current = false
          startSpin()
        }
      })
    })
  }, [spinValue])

  const stopSpin = useCallback(() => {
    if (!spinningRef.current) return
    spinningRef.current = false
    animRef.current?.stop()
    animRef.current = null
    spinValue.stopAnimation()
  }, [spinValue])

  useEffect(() => {
    Animated.spring(scaleValue, {
      toValue: isPlaying ? 1 : scaleWhenPaused,
      friction: 8,
      tension: 55,
      useNativeDriver: true,
    }).start()
  }, [isPlaying, scaleWhenPaused, scaleValue])

  useEffect(() => {
    const songChanged = prevMusicIdRef.current !== null && prevMusicIdRef.current !== (musicId ?? null)
    prevMusicIdRef.current = musicId ?? null
    if (songChanged) {
      stopSpin()
      spinValue.setValue(0)
    }
    if (shouldSpin) {
      startSpin()
    } else {
      stopSpin()
    }
  }, [shouldSpin, musicId, spinValue, startSpin, stopSpin])

  useEffect(() => () => stopSpin(), [stopSpin])

  const spin = spinValue.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  })

  const dims = useMemo(() => {
    const safeSize = Math.max(96, Math.round(size / 2) * 2)
    const haloPad = showOuterHalo ? Math.max(6, Math.round(safeSize * 0.032)) : 0
    const discSize = Math.max(80, Math.round((safeSize - haloPad * 2) / 2) * 2)
    const coverOuter = Math.max(48, Math.round((discSize * 0.65) / 2) * 2)
    const borderW = Math.max(2, Math.round(discSize * 0.012))
    const coverInner = coverOuter - borderW * 2
    return { safeSize, discSize, coverOuter, borderW, coverInner }
  }, [size, showOuterHalo])

  const coverImageStyle = useMemo(() => ({
    width: dims.coverInner,
    height: dims.coverInner,
    borderRadius: dims.coverInner / 2,
  }), [dims.coverInner])

  return (
    <Animated.View
      style={[
        styles.outerWrap,
        {
          width: dims.safeSize,
          height: dims.safeSize,
          borderRadius: dims.safeSize / 2,
          backgroundColor: showOuterHalo
            ? (c.dark ? 'rgba(255,255,255,0.08)' : 'rgba(20,18,28,0.06)')
            : 'transparent',
          borderWidth: showOuterHalo ? 1 : 0,
          borderColor: c.dark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.65)',
          transform: [{ scale: scaleValue }],
        },
      ]}
    >
      <View
        style={[
          styles.discShadow,
          {
            width: dims.discSize,
            height: dims.discSize,
            borderRadius: dims.discSize / 2,
            elevation: isPlaying ? 12 : 6,
          },
        ]}
      >
        {/* 旋转层：黑胶音轨底盘 + 中央圆形专辑封面 */}
        <Animated.View
          style={[
            styles.discBody,
            {
              width: dims.discSize,
              height: dims.discSize,
              borderRadius: dims.discSize / 2,
              transform: [{ rotate: spin }],
            },
          ]}
        >
          <Svg
            width={dims.discSize}
            height={dims.discSize}
            viewBox="0 0 200 200"
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Defs>
              <RadialGradient id="vinylDiscBase" cx="50%" cy="50%" r="50%">
                <Stop offset="0%" stopColor="#0B0B0E" />
                <Stop offset="62%" stopColor="#101014" />
                <Stop offset="71%" stopColor="#1E1E24" />
                <Stop offset="81%" stopColor="#111116" />
                <Stop offset="90%" stopColor="#222229" />
                <Stop offset="96%" stopColor="#131318" />
                <Stop offset="100%" stopColor="#2C2C34" />
              </RadialGradient>
            </Defs>
            <Circle cx="100" cy="100" r="99" fill="url(#vinylDiscBase)" />
            {GROOVE_RADII.map((r, idx) => (
              <Circle
                key={r}
                cx="100"
                cy="100"
                r={r}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="0.55"
                strokeOpacity={idx % 2 === 0 ? 0.1 : 0.055}
              />
            ))}
            <Circle
              cx="100"
              cy="100"
              r="98.5"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="0.9"
              strokeOpacity="0.14"
            />
          </Svg>

          <View
            style={[
              styles.coverRing,
              {
                width: dims.coverOuter,
                height: dims.coverOuter,
                borderRadius: dims.coverOuter / 2,
                borderWidth: dims.borderW,
              },
            ]}
          >
            <Image
              url={picUrl}
              nativeID={nativeID}
              style={coverImageStyle}
            />
          </View>
        </Animated.View>

        {/* 静止环境光反射层：模拟黑胶唱片在光源下的对角线柔光（仅覆盖黑胶外环，不遮挡封面） */}
        <Svg
          width={dims.discSize}
          height={dims.discSize}
          viewBox="0 0 200 200"
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Path
            d="M 17.32 48.33 A 97.5 97.5 0 0 1 63.48 9.60 L 75.65 39.73 A 65 65 0 0 0 44.88 65.56 Z"
            fill="#FFFFFF"
            fillOpacity="0.065"
          />
          <Path
            d="M 27.54 34.76 A 97.5 97.5 0 0 1 48.33 17.32 L 65.56 44.88 A 65 65 0 0 0 51.70 56.51 Z"
            fill="#FFFFFF"
            fillOpacity="0.065"
          />
          <Path
            d="M 182.68 151.67 A 97.5 97.5 0 0 1 136.52 190.40 L 124.35 160.27 A 65 65 0 0 0 155.12 134.44 Z"
            fill="#FFFFFF"
            fillOpacity="0.055"
          />
          <Path
            d="M 172.46 165.24 A 97.5 97.5 0 0 1 151.67 182.68 L 134.44 155.12 A 65 65 0 0 0 148.30 143.49 Z"
            fill="#FFFFFF"
            fillOpacity="0.055"
          />
        </Svg>
      </View>
    </Animated.View>
  )
})

const styles = StyleSheet.create({
  outerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  discShadow: {
    backgroundColor: '#111115',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  discBody: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  coverRing: {
    borderColor: '#09090C',
    backgroundColor: '#1E1E24',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
})
