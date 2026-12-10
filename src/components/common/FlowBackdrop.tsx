import { memo, useId } from 'react'
import { View, StyleSheet } from 'react-native'
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg'
import { useTheme } from '@/store/theme/hook'
import { useFlowColors } from '@/theme/flow'

/** Static vector light, so scrolling never requires a live blur or animation. */
export default memo(() => {
  const id = useId().replace(/:/g, '')
  const theme = useTheme()
  const c = useFlowColors()
  return <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
    <Svg width="100%" height="100%" viewBox="0 0 400 900" preserveAspectRatio="none">
      <Defs>
        <RadialGradient id={`${id}accent`} cx="90%" cy="8%" rx="95%" ry="50%">
          <Stop offset="0" stopColor={c.accent} stopOpacity={theme.isDark ? 0.18 : 0.16} />
          <Stop offset="0.5" stopColor={c.accent} stopOpacity="0.06" />
          <Stop offset="1" stopColor={c.accent} stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id={`${id}cool`} cx="0%" cy="55%" rx="85%" ry="60%">
          <Stop offset="0" stopColor="#A2A0DE" stopOpacity={theme.isDark ? 0.06 : 0.08} />
          <Stop offset="1" stopColor="#A2A0DE" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="400" height="900" fill={c.background} />
      <Rect width="400" height="900" fill={`url(#${id}accent)`} />
      <Rect width="400" height="900" fill={`url(#${id}cool)`} />
    </Svg>
  </View>
})
