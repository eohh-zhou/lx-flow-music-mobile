import { useFlowColors } from '@/theme/flow'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView, View, TouchableOpacity } from 'react-native'
import { Icon } from '@/components/common/Icon'
import HistorySearch, { type HistorySearchType } from './HistorySearch'
import HotSearch, { type HotSearchType } from './HotSearch'

interface BlankViewProps {
  onSearch: (keyword: string) => void
}
type Source = LX.OnlineSource | 'all'

export interface BlankViewType {
  show: (source: Source) => void
}

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  // const [listType, setListType] = useState<SearchState['searchType']>('music')
  const [visible, setVisible] = useState(false)
  const hotSearchRef = useRef<HotSearchType>(null)
  const historySearchRef = useRef<HistorySearchType>(null)
  const isShowHotSearch = useSettingValue('search.isShowHotSearch')
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const t = useI18n()
  const theme = useTheme()
  const c = useFlowColors()

  const handleShow = (source: Source) => {
    hotSearchRef.current?.show(source)
    historySearchRef.current?.show()
  }

  useImperativeHandle(
    ref,
    () => ({
      show(source) {
        if (visible) handleShow(source)
        else {
          setVisible(true)
          requestAnimationFrame(() => {
            handleShow(source)
          })
        }
      },
    }),
    [visible]
  )

  return visible ? (
    isShowHotSearch || isShowHistorySearch ? (
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.content}>
          <View style={{ paddingTop: 20, paddingBottom: 10 }}><Text size={20} color={c.text} style={{ fontWeight: '700', marginBottom: 7 }}>探索音乐</Text><Text size={12} color={c.muted}>换种心情，遇见新的旋律</Text></View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginVertical: 8 }}>
            {['华语经典', '轻音乐', '治愈系', '纯音乐'].map((label, index) => <TouchableOpacity key={label} accessibilityRole="button" onPress={() => onSearch(label)} style={{ width: '47%', flexGrow: 1, minHeight: 78, borderRadius: 20, padding: 14, backgroundColor: index % 2 ? c.glass : c.tint, borderWidth: 0.5, borderColor: c.glassLine, justifyContent: 'space-between', gap: 9 }}><Icon name={index % 2 ? 'music_time' : 'album'} color={c.accent} rawSize={21} /><Text size={15} color={c.text} style={{ fontWeight: '600' }}>{label}</Text></TouchableOpacity>)}
          </View>
          {/*{isShowHotSearch ? <HotSearch ref={hotSearchRef} onSearch={onSearch} /> : null}*/}
          {/*{isShowHistorySearch ? (*/}
            <HistorySearch ref={historySearchRef} onSearch={onSearch} />
          {/*) : null}*/}
        </View>
      </ScrollView>
    ) : (
      <View style={styles.welcome}>
        <Text size={22} color={theme['c-font-label']}>
          {t('search__welcome')}
        </Text>
      </View>
    )
  ) : null
})

const styles = createStyle({
  content: {
    // paddingTop: 15,
    paddingBottom: 15,
    paddingLeft: 22,
    paddingRight: 22,
  },
  welcome: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
