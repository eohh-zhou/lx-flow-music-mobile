import { useRef, forwardRef, useImperativeHandle } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import FlowIcon from '@/components/common/FlowIcon'
import Text from '@/components/common/Text'
import { setNavActiveId } from '@/core/common'
import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import SearchInput, { type SearchInputType, type SearchInputProps } from './SearchInput'
import { createStyle } from '@/utils/tools'
import { useFlowColors } from '@/theme/flow'
import { type Source as MusicSource } from '@/store/search/music/state'
import { type Source as SonglistSource } from '@/store/search/songlist/state'

type Sources = Readonly<Array<MusicSource | SonglistSource>>
type SourceSelectorProps = _SourceSelectorProps<Sources>
type SourceSelectorType = _SourceSelectorType<Sources>

export interface HeaderBarProps {
  onSourceChange: SourceSelectorProps['onSourceChange']
  onTipSearch: SearchInputProps['onChangeText']
  onSearch: SearchInputProps['onSubmit']
  onHideTipList: SearchInputProps['onBlur']
  onShowTipList: SearchInputProps['onTouchStart']
}

export interface HeaderBarType {
  setSourceList: SourceSelectorType['setSourceList']
  setText: SearchInputType['setText']
  blur: SearchInputType['blur']
  focus: SearchInputType['focus']
}

export default forwardRef<HeaderBarType, HeaderBarProps>(
  ({ onSourceChange, onTipSearch, onSearch, onHideTipList, onShowTipList }, ref) => {
    const sourceSelectorRef = useRef<SourceSelectorType>(null)
    const searchInputRef = useRef<SearchInputType>(null)
    const c = useFlowColors()

    useImperativeHandle(
      ref,
      () => ({
        setSourceList(list, source) {
          sourceSelectorRef.current?.setSourceList(list, source)
        },
        setText(text) {
          searchInputRef.current?.setText(text)
        },
        blur() {
          searchInputRef.current?.blur()
        },
        focus() {
          searchInputRef.current?.focus()
        },
      }),
      []
    )

    const handlePressSearch = () => {
      const current = searchInputRef.current?.getText() ?? ''
      if (current) {
        onSearch(current)
      } else {
        searchInputRef.current?.focus()
      }
    }

    return (
      <View style={styles.row}>
        <View
          style={[
            styles.searchBar,
            {
              backgroundColor: c.glass,
              borderColor: c.glassLine,
              borderWidth: StyleSheet.hairlineWidth,
            },
          ]}
        >
          <View style={styles.selector}>
            <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} center />
          </View>
          <View style={[styles.divider, { backgroundColor: c.glassLine }]} />
          <SearchInput
            ref={searchInputRef}
            onChangeText={onTipSearch}
            onSubmit={onSearch}
            onBlur={onHideTipList}
            onTouchStart={onShowTipList}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="听歌识曲"
            onPress={() => {
              searchInputRef.current?.blur()
              setNavActiveId('nav_song_recognizer')
            }}
            style={styles.recognizerBtn}
          >
            <FlowIcon name="svg:mic-wave" size={19} color={c.accent} />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="搜索"
          onPress={handlePressSearch}
          style={styles.searchBtn}
        >
          <Text size={14.5} color={c.text} style={styles.searchBtnText}>
            搜索
          </Text>
        </TouchableOpacity>
      </View>
    )
  }
)

const styles = createStyle({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginBottom: 8,
    gap: 6,
    zIndex: 2,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    paddingRight: 4,
  },
  selector: {
    height: '100%',
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    marginRight: 4,
  },
  recognizerBtn: {
    width: 38,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  searchBtn: {
    minWidth: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  searchBtnText: {
    fontWeight: '600',
  },
})
