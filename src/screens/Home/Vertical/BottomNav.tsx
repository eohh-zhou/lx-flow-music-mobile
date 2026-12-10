import { View, TouchableOpacity, StyleSheet } from 'react-native'
import Text from '@/components/common/Text'
import FlowIcon from '@/components/common/FlowIcon'
import { useNavActiveId } from '@/store/common/hook'
import { setNavActiveId } from '@/core/common'
import { useFlowColors } from '@/theme/flow'
import { FLOW_TABS, primaryTab } from '@/config/flowUi'
import { useKeyboard } from '@/utils/hooks'

export default () => {
  const active = primaryTab(useNavActiveId())
  const colors = useFlowColors()
  const { keyboardShown } = useKeyboard()
  if (keyboardShown) return null
  return <View style={[styles.bar, { backgroundColor: colors.glass, borderColor: colors.glassLine }]}>
    {FLOW_TABS.map(tab => <TouchableOpacity key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: active === tab.id }} onPress={() => setNavActiveId(tab.id)} style={styles.tab}>
      <View style={[styles.icon, { backgroundColor: active === tab.id ? colors.tint : 'transparent' }]}>
        <FlowIcon name={tab.icon} size={22} color={active === tab.id ? colors.accent : colors.muted} />
      </View>
      <Text size={12} color={active === tab.id ? colors.accent : colors.muted} style={{ fontWeight: active === tab.id ? '700' : '400' }}>{tab.label}</Text>
    </TouchableOpacity>)}
  </View>
}
const styles = StyleSheet.create({
  bar: { flexDirection: 'row', paddingTop: 6, paddingBottom: 6, marginHorizontal: 14, marginBottom: 8, borderRadius: 28, borderWidth: StyleSheet.hairlineWidth, shadowColor: '#302232', shadowOpacity: 0.04, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 46, gap: 2 },
  icon: { width: 52, height: 28, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
})
