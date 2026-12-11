import { useRef, forwardRef, useImperativeHandle } from 'react'
import { TouchableOpacity, View } from 'react-native'
import FlowIcon from '@/components/common/FlowIcon'
import { setNavActiveId } from '@/core/common'

// import music from '@/utils/musicSdk'
// import InsetShadow from 'react-native-inset-shadow'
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

    return (
      <View style={{ ...styles.searchBar, backgroundColor: c.glass, borderColor: c.glassLine, borderWidth: 0.5 }}>
        <View style={styles.selector}>
          <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} center />
        </View>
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
          <FlowIcon name="svg:mic-wave" size={20} color={c.accent} />
        </TouchableOpacity>
      </View>
    )
  }
)

const styles = createStyle({
  searchBar: {
    flexDirection: 'row',
    height: 50,
    flexShrink: 0,
    marginHorizontal: 22,
    marginBottom: 10,
    borderRadius: 18,
    alignItems: 'center',
    zIndex: 2,
    paddingRight: 10,

  },
  selector: {
    // width: 86,
  },
  recognizerBtn: {
    width: 42,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
})
