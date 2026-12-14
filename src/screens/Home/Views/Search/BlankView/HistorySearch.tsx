import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import { type InitState } from '@/store/hotSearch/state'
import Text from '@/components/common/Text'
import { toast } from '@/utils/tools'
import { useFlowColors } from '@/theme/flow'
import { useI18n } from '@/lang'
import { clearHistoryList, getSearchHistory, removeHistoryWord } from '@/core/search/search'
import { Icon } from '@/components/common/Icon'

export type List = NonNullable<InitState['sourceList'][keyof InitState['sourceList']]>

const COLLAPSED_LIMIT = 8

interface HistorySearchProps {
  onSearch: (keyword: string) => void
  onHistoryLoaded?: (list: string[]) => void
}
export interface HistorySearchType {
  show: () => void
}

export default forwardRef<HistorySearchType, HistorySearchProps>(({ onSearch, onHistoryLoaded }, ref) => {
  const [list, setList] = useState<List>([])
  const [expanded, setExpanded] = useState(false)
  const isUnmountedRef = useRef(false)
  const onHistoryLoadedRef = useRef(onHistoryLoaded)
  onHistoryLoadedRef.current = onHistoryLoaded
  const t = useI18n()
  const c = useFlowColors()

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  const loadHistory = useCallback(() => {
    void getSearchHistory().then((history) => {
      if (isUnmountedRef.current) return
      setList(history)
      onHistoryLoadedRef.current?.(history)
    })
  }, [])

  useEffect(() => {
    loadHistory()
  }, [loadHistory])

  useImperativeHandle(
    ref,
    () => ({
      show() {
        loadHistory()
      },
    }),
    [loadHistory]
  )

  const handleClear = useCallback(() => {
    clearHistoryList()
    setList([])
    setExpanded(false)
    onHistoryLoadedRef.current?.([])
    toast('已清空搜索历史')
  }, [])

  const handleRemove = useCallback((keyword: string) => {
    setList((prev) => {
      const next = [...prev]
      const index = next.indexOf(keyword)
      if (index < 0) return prev
      next.splice(index, 1)
      removeHistoryWord(index)
      onHistoryLoadedRef.current?.(next)
      return next
    })
    toast('已删除该条搜索历史')
  }, [])

  if (!list.length) return null

  const canCollapse = list.length > COLLAPSED_LIMIT
  const visibleList = canCollapse && !expanded ? list.slice(0, COLLAPSED_LIMIT) : list

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text size={15} color={c.text} style={styles.sectionTitle}>
          {t('search_history_search')}
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="清空搜索历史"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          onPress={handleClear}
          style={styles.clearBtn}
        >
          <Icon name="eraser" color={c.muted} rawSize={16} />
        </TouchableOpacity>
      </View>

      <View style={styles.chipWrap}>
        {visibleList.map((keyword) => (
          <TouchableOpacity
            key={keyword}
            activeOpacity={0.76}
            accessibilityRole="button"
            accessibilityLabel={`搜索 ${keyword}`}
            onPress={() => onSearch(keyword)}
            onLongPress={() => handleRemove(keyword)}
            style={[
              styles.chip,
              {
                backgroundColor: c.glass,
                borderColor: c.glassLine,
              },
            ]}
          >
            <Text color={c.text} size={13} numberOfLines={1} style={styles.chipText}>
              {keyword}
            </Text>
          </TouchableOpacity>
        ))}

        {canCollapse ? (
          <TouchableOpacity
            activeOpacity={0.76}
            accessibilityRole="button"
            accessibilityLabel={expanded ? '收起搜索历史' : '展开全部搜索历史'}
            onPress={() => setExpanded((v) => !v)}
            style={[
              styles.chip,
              {
                backgroundColor: c.glass,
                borderColor: c.glassLine,
              },
            ]}
          >
            <Text color={c.muted} size={12.5}>
              {expanded ? '收起 ▴' : '展开 ▾'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: {
    fontWeight: '700',
  },
  clearBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '100%',
  },
  chipText: {
    maxWidth: 220,
  },
})
