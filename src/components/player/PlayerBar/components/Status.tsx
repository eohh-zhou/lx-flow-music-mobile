import { useLrcPlay } from '@/plugins/lyric'
import { useIsPlay, usePlayerMusicInfo, useStatusText } from '@/store/player/hook'
import { useFlowColors } from '@/theme/flow'
import Text from '@/components/common/Text'

export default ({ autoUpdate }: { autoUpdate: boolean }) => {
  const { text } = useLrcPlay(autoUpdate)
  const statusText = useStatusText()
  const isPlay = useIsPlay()
  const musicInfo = usePlayerMusicInfo()
  const c = useFlowColors()

  const liveText = (isPlay ? text : statusText)?.trim()
  const fallbackSinger = musicInfo.singer?.trim() || ''
  const display = liveText || fallbackSinger

  return (
    <Text numberOfLines={1} size={11.5} color={c.muted}>
      {display}
    </Text>
  )
}
