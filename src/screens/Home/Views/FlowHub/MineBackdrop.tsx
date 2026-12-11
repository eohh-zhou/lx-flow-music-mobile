import { memo, useEffect, useId, useState } from 'react'
import { Image as RNImage, StyleSheet, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import FlowArtwork from '@/components/common/FlowArtwork'
import { type ProfileBgPreset } from '@/core/userProfile'

const MoonMountainBackdrop = memo(() => {
  const skyId = useId().replace(/:/g, '')
  const moonGlowId = useId().replace(/:/g, '')
  return (
    <Svg width="100%" height="100%" viewBox="0 0 400 340" preserveAspectRatio="xMidYMid slice">
      <Defs>
        <LinearGradient id={skyId} x1="0" y1="0" x2="0.2" y2="1">
          <Stop offset="0" stopColor="#5D6B86" />
          <Stop offset="0.45" stopColor="#3B4260" />
          <Stop offset="0.82" stopColor="#23263B" />
          <Stop offset="1" stopColor="#161826" />
        </LinearGradient>
        <RadialGradient id={moonGlowId} cx="0.72" cy="0.22" r="0.38">
          <Stop offset="0" stopColor="#FFF5E6" stopOpacity="0.48" />
          <Stop offset="0.45" stopColor="#D6CCE8" stopOpacity="0.16" />
          <Stop offset="1" stopColor="#3B4260" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="400" height="340" fill={`url(#${skyId})`} />
      <Rect width="400" height="340" fill={`url(#${moonGlowId})`} />
      {/* Subtle diagonal wire / atmospheric streak */}
      <Path d="M -10 135 Q 190 95 410 42" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="1" fill="none" />
      {/* Full glowing moon */}
      <Circle cx="288" cy="76" r="34" fill="#F8F1E7" opacity="0.92" />
      <Circle cx="279" cy="68" r="9" fill="#DDD2C6" opacity="0.35" />
      <Circle cx="298" cy="84" r="6" fill="#DDD2C6" opacity="0.28" />
      {/* Distant stars */}
      {[
        [52, 48, 1.3, 0.7],
        [94, 82, 1.0, 0.55],
        [148, 36, 1.4, 0.65],
        [204, 62, 1.0, 0.5],
        [348, 44, 1.2, 0.6],
        [368, 118, 1.1, 0.45],
        [34, 108, 0.9, 0.4],
      ].map(([cx, cy, r, op], i) => (
        <Circle key={i} cx={cx} cy={cy} r={r} fill="#FFFFFF" opacity={op} />
      ))}
      {/* Layered mountain silhouettes */}
      <Path
        d="M 0 268 Q 74 222 146 254 T 296 242 Q 354 222 400 250 L 400 340 L 0 340 Z"
        fill="#24273E"
        opacity="0.72"
      />
      <Path
        d="M 0 294 Q 88 258 176 286 T 340 274 Q 374 268 400 282 L 400 340 L 0 340 Z"
        fill="#161829"
        opacity="0.92"
      />
    </Svg>
  )
})

const ScrimOverlay = memo(() => {
  const scrimId = useId().replace(/:/g, '')
  return (
    <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id={scrimId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#0E101C" stopOpacity="0.34" />
          <Stop offset="0.38" stopColor="#0E101C" stopOpacity="0.16" />
          <Stop offset="0.75" stopColor="#0E101C" stopOpacity="0.54" />
          <Stop offset="1" stopColor="#0E101C" stopOpacity="0.8" />
        </LinearGradient>
      </Defs>
      <Rect width="100" height="100" fill={`url(#${scrimId})`} />
    </Svg>
  )
})

const toImageUri = (path: string): string => {
  const trimmed = path.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('/')) return `file://${trimmed}`
  return trimmed
}

export default memo(({ bgPath, bgPreset }: { bgPath: string; bgPreset: ProfileBgPreset }) => {
  const [failed, setFailed] = useState(false)
  const imageUri = toImageUri(bgPath)

  useEffect(() => {
    setFailed(false)
  }, [imageUri])

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Always render preset backdrop underneath so a missing or loading image never shows an ugly placeholder icon */}
      {bgPreset === 'moon' ? <MoonMountainBackdrop /> : <FlowArtwork variant={bgPreset} />}
      {imageUri && !failed ? (
        <RNImage
          source={{ uri: imageUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : null}
      <ScrimOverlay />
    </View>
  )
})
