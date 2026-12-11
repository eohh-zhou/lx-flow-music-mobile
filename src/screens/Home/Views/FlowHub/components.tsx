import { View, TouchableOpacity, StyleSheet } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import FlowIcon from '@/components/common/FlowIcon'
import { useFlowColors } from '@/theme/flow'

export type HubAction = {
  key?: string
  title: string
  detail?: string
  badge?: string
  icon: string
  cover?: string
  useCover?: boolean
  onPress: () => void
}

export const ActionGrid = ({ items }: { items: HubAction[] }) => {
  const c = useFlowColors()
  return <View style={styles.grid}>{items.map(item => <TouchableOpacity key={item.key ?? item.title} accessibilityRole="button" onPress={item.onPress} style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
    <View style={styles.cardTop}>
      <View style={[styles.icon, { backgroundColor: c.tint }]}><FlowIcon name={item.icon} size={21} color={c.accent} /></View>
      {!!item.badge && <View style={[styles.badge, { backgroundColor: c.tint }]}><Text size={10} color={c.accent} style={styles.bold}>{item.badge}</Text></View>}
    </View>
    <Text size={15} color={c.text} style={styles.bold}>{item.title}</Text>
    {!!item.detail && <Text size={11} color={c.muted} numberOfLines={2}>{item.detail}</Text>}
  </TouchableOpacity>)}</View>
}

export const SectionTitle = ({ title, action, onPress }: { title: string; action?: string; onPress?: () => void }) => {
  const c = useFlowColors()
  return <View style={styles.heading}><Text size={18} color={c.text} style={styles.bold}>{title}</Text>
    {action && <TouchableOpacity accessibilityRole="button" onPress={onPress} style={styles.action}><Text size={12} color={c.accent}>{action}</Text><FlowIcon name="chevron-right" size={14} color={c.accent} /></TouchableOpacity>}
  </View>
}

export const ActionRows = ({ items }: { items: HubAction[] }) => {
  const c = useFlowColors()
  return <View style={[styles.rows, { backgroundColor: c.glass, borderColor: c.glassLine }]}>{items.map((item, index) => <TouchableOpacity key={item.key ?? item.title} accessibilityRole="button" onPress={item.onPress} style={[styles.row, index > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth }]}>
    {item.useCover || item.cover ? (
      <Image url={item.cover} style={styles.rowCover} />
    ) : (
      <View style={[styles.rowIcon, { backgroundColor: c.tint }]}><FlowIcon name={item.icon} color={c.accent} size={19} /></View>
    )}
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text size={14} color={c.text} style={styles.bold} numberOfLines={1}>{item.title}</Text>{!!item.detail && <Text size={11} color={c.muted} numberOfLines={1}>{item.detail}</Text>}</View>
    {!!item.badge && <View style={[styles.badge, { backgroundColor: c.tint }]}><Text size={10} color={c.accent} style={styles.bold}>{item.badge}</Text></View>}
    <FlowIcon name="chevron-right" color={c.muted} size={15} />
  </TouchableOpacity>)}</View>
}

export const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 96 }, bold: { fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: { flexGrow: 1, width: '47%', borderRadius: 18, padding: 14, minHeight: 104, gap: 6, borderWidth: StyleSheet.hairlineWidth },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  icon: { width: 36, height: 36, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  rowIcon: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  rowCover: { width: 46, height: 46, borderRadius: 10 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 46, marginTop: 10, gap: 8 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 40 },
  rows: { paddingHorizontal: 14, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  row: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
})
