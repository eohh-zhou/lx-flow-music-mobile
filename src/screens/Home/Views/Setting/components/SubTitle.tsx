import { View } from 'react-native'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
export default ({ title, children }: { title: string; children: React.ReactNode }) => {
  const c = useFlowColors()
  return <View style={{ backgroundColor: c.surface, borderRadius: 18, padding: 16, marginBottom: 14 }}>
    <Text color={c.text} size={16} style={{ fontWeight: '600', marginBottom: 13 }}>{title}</Text>{children}
  </View>
}
