import { View, TouchableOpacity } from 'react-native'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'

export default () => {
  const c = useFlowColors()
  return <View style={{ alignItems: 'center', padding: 16, paddingTop: 12, gap: 8 }}>
    <View style={{ width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: c.tint }}><Icon name="album" rawSize={24} color={c.accent} /></View>
    <Text size={18} color={c.text} style={{ fontWeight: '700' }}>把喜欢的歌，放在这里</Text>
    <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>在歌曲菜单中收藏，或添加到这个歌单。</Text>
    <TouchableOpacity accessibilityRole="button" onPress={() => setNavActiveId('nav_search')} style={{ backgroundColor: c.accent, borderRadius: 24, minHeight: 44, paddingHorizontal: 28, alignItems: 'center', justifyContent: 'center', marginTop: 4 }}><Text color={c.onAccent} style={{ fontWeight: '600' }}>去找喜欢的歌</Text></TouchableOpacity>
  </View>
}
