import { TouchableOpacity, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { playNext, playPrev, togglePlay } from '@/core/player/player'
import { useIsPlay } from '@/store/player/hook'
import { useFlowColors } from '@/theme/flow'

export default ({ compact = false }: { compact?: boolean }) => {
  const playing = useIsPlay()
  const c = useFlowColors()
  const btnSize = compact ? 58 : 68
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-evenly',
        paddingVertical: compact ? 8 : 14,
      }}
    >
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="上一首"
        onPress={() => {
          void playPrev()
        }}
        style={{ width: 54, height: 54, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="prevMusic" rawSize={compact ? 26 : 30} color={c.text} />
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={playing ? '暂停' : '播放'}
        onPress={togglePlay}
        style={{
          width: btnSize,
          height: btnSize,
          borderRadius: btnSize / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.accent,
          elevation: 6,
        }}
      >
        <View style={playing ? undefined : { marginLeft: 3 }}>
          <Icon name={playing ? 'pause' : 'play'} rawSize={compact ? 26 : 30} color={c.onAccent} />
        </View>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="下一首"
        onPress={() => {
          void playNext()
        }}
        style={{ width: 54, height: 54, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="nextMusic" rawSize={compact ? 26 : 30} color={c.text} />
      </TouchableOpacity>
    </View>
  )
}
