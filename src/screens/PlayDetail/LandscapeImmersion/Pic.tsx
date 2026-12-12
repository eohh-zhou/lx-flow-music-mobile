import { memo, useMemo } from 'react'
import { View } from 'react-native'
import { useIsPlay, usePlayerMusicInfo, usePlayMusicInfo } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import { useSettingValue } from '@/store/setting/hook'
import { createStyle } from '@/utils/tools'
import VinylDisc from '@/components/player/VinylDisc'

export default memo(() => {
  const musicInfo = usePlayerMusicInfo()
  const playMusicInfo = usePlayMusicInfo()
  const pic = useMemo(() => {
    return musicInfo.pic || (playMusicInfo.musicInfo ? ('progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo.pic : playMusicInfo.musicInfo.pic) : null)
  }, [musicInfo.pic, playMusicInfo.musicInfo])
  const { width: winWidth, height: winHeight } = useWindowSize()
  const isPlay = useIsPlay()
  const isCoverSpin = useSettingValue('playDetail.isCoverSpin')

  const discSize = useMemo(() => {
    return Math.min(winWidth * 0.55, winHeight * 0.8)
  }, [winWidth, winHeight])

  return (
    <View style={styles.container}>
      <VinylDisc
        size={discSize}
        picUrl={pic}
        musicId={musicInfo.id}
        isPlaying={isPlay}
        spinEnabled={isCoverSpin}
        showOuterHalo
      />
    </View>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
})
