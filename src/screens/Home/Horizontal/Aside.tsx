import { ScrollView, TouchableOpacity, View, StyleSheet } from 'react-native'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { setNavActiveId } from '@/core/common'
import { useFlowColors } from '@/theme/flow'
import { FLOW_TABS, primaryTab } from '@/config/flowUi'
import Text from '@/components/common/Text'
import FlowIcon from '@/components/common/FlowIcon'

export default () => {
  const c = useFlowColors()
  const top = useStatusbarHeight()
  const active = primaryTab(useNavActiveId())
  return <View style={{ width: 72, paddingTop: top, borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.line }}>
    <ScrollView contentContainerStyle={{ paddingVertical: 10 }} showsVerticalScrollIndicator={false}>
      {FLOW_TABS.map(tab => <TouchableOpacity key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: active === tab.id }} onPress={() => setNavActiveId(tab.id)} style={{ minHeight: 68, alignItems: 'center', justifyContent: 'center', gap: 6, margin: 4, borderRadius: 18, backgroundColor: active === tab.id ? c.tint : 'transparent' }}>
        <FlowIcon name={tab.icon} size={22} color={active === tab.id ? c.accent : c.muted} /><Text size={11} color={active === tab.id ? c.accent : c.muted}>{tab.label}</Text>
      </TouchableOpacity>)}
    </ScrollView>
  </View>
}
