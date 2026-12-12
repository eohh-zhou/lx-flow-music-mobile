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
  const isRoam = active === 'nav_roam'
  const barBg = isRoam ? '#090A0F' : (colors.dark ? colors.surface : '#FFFFFF')
  const topBorder = isRoam ? 'rgba(255,255,255,0.08)' : colors.line
  return (
    <View style={[styles.bar, { backgroundColor: barBg, borderTopColor: topBorder }]}>
      {FLOW_TABS.map((tab) => {
        const selected = active === tab.id
        const activeColor = isRoam ? '#FF5C82' : colors.accent
        const inactiveColor = isRoam ? 'rgba(255,255,255,0.58)' : colors.muted
        const pillBg = selected
          ? (isRoam ? 'rgba(255,92,130,0.18)' : colors.tint)
          : 'transparent'
        return (
          <TouchableOpacity
            key={tab.id}
            activeOpacity={0.76}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected }}
            onPress={() => setNavActiveId(tab.id)}
            style={styles.tab}
          >
            <View style={[styles.icon, { backgroundColor: pillBg }]}>
              <FlowIcon name={tab.icon} size={21} color={selected ? activeColor : inactiveColor} />
            </View>
            <Text
              size={11}
              color={selected ? activeColor : inactiveColor}
              style={{ fontWeight: selected ? '700' : '500' }}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    width: '100%',
    paddingTop: 6,
    paddingBottom: 10,
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    gap: 2,
  },
  icon: {
    width: 52,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
