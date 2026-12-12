import { memo, useMemo } from 'react'
import { View } from 'react-native'
import { usePlayerMusicInfo, useIsPlay } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { createStyle } from '@/utils/tools'
import { HEADER_HEIGHT } from './components/Header'
import { BTN_WIDTH } from './MoreBtn/Btn'
import { marginLeft } from './constant'
import { useStatusbarHeight } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import VinylDisc from '@/components/player/VinylDisc'

export default memo(({ componentId: _componentId }: { componentId: string }) => {
  const musicInfo = usePlayerMusicInfo()
  const { width: winWidth, height: winHeight } = useWindowSize()
  const statusBarHeight = useStatusbarHeight()
  const isPlay = useIsPlay()
  const isCoverSpin = useSettingValue('playDetail.isCoverSpin')

  const discSize = useMemo(() => {
    let imgWidth = Math.min(
      (winWidth * 0.45 - marginLeft - BTN_WIDTH) * 0.80,
      (winHeight - statusBarHeight - HEADER_HEIGHT) * 0.64,
    )
    imgWidth -= imgWidth * (global.lx.fontSize - 1) * 0.3
    return imgWidth
  }, [winWidth, winHeight, statusBarHeight])

  let contentHeight = (winHeight - statusBarHeight - HEADER_HEIGHT) * 0.66
  contentHeight -= contentHeight * (global.lx.fontSize - 1) * 0.2

  return (
    <View style={{ ...styles.container, height: contentHeight }}>
      <VinylDisc
        size={discSize}
        picUrl={musicInfo.pic}
        musicId={musicInfo.id}
        isPlaying={isPlay}
        spinEnabled={isCoverSpin}
        nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic}
        showOuterHalo
      />
    </View>
  )
})

const styles = createStyle({
  container: {
    flexShrink: 1,
    flexGrow: 0,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
})
