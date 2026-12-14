import { useEffect, useState } from 'react'
import { View, TouchableOpacity } from 'react-native'
import { type SearchType } from '@/store/search/state'
import { useI18n } from '@/lang'
import Text from '@/components/common/Text'
import { useFlowColors } from '@/theme/flow'
import { getSearchSetting } from '@/utils/data'

export default () => {
  const t = useI18n()
  const c = useFlowColors()
  const [type, setType] = useState<SearchType>('music')
  useEffect(() => { let active = true; void getSearchSetting().then(info => { if (active) setType(info.type) }); return () => { active = false } }, [])
  return <View style={{ flexDirection: 'row', paddingHorizontal: 18, paddingBottom: 8, gap: 6 }}>
    {(['music', 'songlist', 'singer', 'album'] as const).map(id => <TouchableOpacity key={id} accessibilityRole="tab" accessibilityState={{ selected: type === id }} onPress={() => { setType(id); global.app_event.searchTypeChanged(id) }} style={{ flex: 1, minHeight: 38, borderRadius: 14, backgroundColor: type === id ? c.tint : 'transparent', justifyContent: 'center', alignItems: 'center' }}>
      <Text size={14} color={type === id ? c.accent : c.muted} style={{ fontWeight: type === id ? '700' : '400' }}>{t(`search_type_${id}`)}</Text>
    </TouchableOpacity>)}
  </View>
}
