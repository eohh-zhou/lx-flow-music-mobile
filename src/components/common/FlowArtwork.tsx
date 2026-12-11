import { useId } from 'react'
import Svg, { Defs, LinearGradient, Stop, Rect, Circle, Path, G } from 'react-native-svg'

/** Original vector artwork; no remote images or reference-app assets are needed. */
export default ({ variant = 'rose' }: { variant?: 'rose' | 'night' | 'blue' | 'sunset' }) => {
  const id = useId().replace(/:/g, '')
  const palette =
    variant === 'night'
      ? ['#343350', '#8273B2', '#C5B3E1']
      : variant === 'blue'
        ? ['#194F72', '#4A9CA8', '#B1DAD6']
        : variant === 'sunset'
          ? ['#A8433E', '#E07A5F', '#F6C7A9']
          : ['#9B3557', '#DB7786', '#F7C6B8']
  return <Svg width="100%" height="100%" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">
    <Defs><LinearGradient id={id} x1="0" y1="1" x2="1" y2="0"><Stop offset="0" stopColor={palette[0]} /><Stop offset="0.6" stopColor={palette[1]} /><Stop offset="1" stopColor={palette[2]} /></LinearGradient></Defs>
    <Rect width="400" height="300" fill={`url(#${id})`} />
    <Circle cx="350" cy="20" r="155" fill="#FFFFFF" opacity="0.08" />
    <Circle cx="350" cy="20" r="115" fill="none" stroke="#FFFFFF" opacity="0.16" />
    <G transform="translate(266,150) rotate(-25)">
      <Circle r="104" fill="#191824" opacity="0.87" />
      {[94, 84, 73, 62].map(r => <Circle key={r} r={r} fill="none" stroke="#FFFFFF" opacity="0.12" />)}
      <Circle r="39" fill={palette[2]} /><Circle r="7" fill="#252333" />
      <Path d="M -93 -12 A 94 94 0 0 1 -25 -91" fill="none" stroke="#FFFFFF" strokeWidth="3" opacity="0.3" />
    </G>
    <Path d="M -20 280 Q 60 130 180 310" fill="none" stroke="#FFFFFF" strokeWidth="1" opacity="0.18" />
  </Svg>
}
