import { memo } from 'react'
import { View } from 'react-native'

import MoreBtn from './components/MoreBtn'
import { TrackTitle } from '../components/Header'
import PlayInfo from './components/PlayInfo'
import ControlBtn from './components/ControlBtn'
import { createStyle } from '@/utils/tools'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'

export default memo(
  ({
    componentId,
    compact = false,
    onOpenQueue,
  }: {
    componentId: string
    compact?: boolean
    onOpenQueue?: () => void
  }) => {
    return (
      <View
        style={[styles.container, compact && styles.compactContainer]}
        nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}
      >
        {compact ? null : <TrackTitle />}
        <PlayInfo />
        <ControlBtn compact={compact} />
        <MoreBtn componentId={componentId} onOpenQueue={onOpenQueue} />
      </View>
    )
  }
)

const styles = createStyle({
  container: {
    flex: 0,
    width: '100%',
    paddingHorizontal: 26,
    paddingBottom: 14,
    paddingTop: 4,
    flexDirection: 'column',
  },
  compactContainer: {
    paddingBottom: 10,
    paddingTop: 2,
  },
})
