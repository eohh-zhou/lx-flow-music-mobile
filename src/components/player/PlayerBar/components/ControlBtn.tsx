import { TouchableOpacity, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { useIsPlay, usePlayerMusicInfo } from '@/store/player/hook'
import { togglePlay } from '@/core/player/player'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'

export default () => {
  const playing = useIsPlay()
  const music = usePlayerMusicInfo()
  const c = useFlowColors()
  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={playing ? '暂停' : '播放'}
    onPress={() => { if (music.id) togglePlay(); else setNavActiveId('nav_search') }}
    style={{ width: 38, height: 38, borderRadius: 19, marginLeft: 6, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}
  >
    <View style={!playing ? { marginLeft: 2 } : undefined}>
      <Icon name={playing ? 'pause' : 'play'} rawSize={19} color={c.onAccent} />
    </View>
  </TouchableOpacity>
}
