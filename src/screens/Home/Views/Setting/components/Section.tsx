import { View } from 'react-native'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
export default ({ title, children }: { title: string; children: React.ReactNode }) => {
  const c = useFlowColors()
  return <View><Text size={23} color={c.text} style={{ fontWeight: '700', marginBottom: 20 }}>{title}</Text>{children}</View>
}
