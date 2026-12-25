import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  PanResponder,
  StyleSheet,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import Svg, { Path } from 'react-native-svg'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { useFlowColors } from '@/theme/flow'
import { getListMusics, overwriteListMusics } from '@/core/list'
import { saveListPosition } from '@/utils/data'
import { confirmDialog, toast } from '@/utils/tools'
import {
  clampIndex,
  computeTargetIndex,
  hasOrderChanged,
  moveItem,
  moveItemToTop,
} from './reorderUtils'

export const REORDER_ROW_HEIGHT = 66
const DRAG_HANDLE_ZONE_WIDTH = 60
const AUTO_SCROLL_EDGE = 74
const AUTO_SCROLL_STEP = 14
const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const DragHandleIcon = ({ color }: { color: string }) => (
  <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 7h16M4 12h16M4 17h16"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
    />
  </Svg>
)

const PinTopIcon = ({ color }: { color: string }) => (
  <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
    <Path
      d="M5 5h14M12 19V9M7.5 13.5L12 9l4.5 4.5"
      stroke={color}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
)

interface ReorderRowProps {
  item: LX.Music.MusicInfo
  index: number
  isDragging: boolean
  isHighlighted: boolean
  isFirst: boolean
  onPinTop: (index: number) => void
}

const ReorderRow = memo(
  ({ item, index, isDragging, isHighlighted, isFirst, onPinTop }: ReorderRowProps) => {
    const c = useFlowColors()

    return (
      <View
        style={[
          styles.row,
          {
            height: REORDER_ROW_HEIGHT,
            borderBottomColor: c.line,
            backgroundColor: isDragging
              ? c.accentSoft
              : isHighlighted
                ? c.tint
                : 'transparent',
            opacity: isDragging ? 0.24 : 1,
          },
        ]}
      >
        <View style={styles.indexCol}>
          <Text size={12} color={isHighlighted ? c.accent : c.muted} style={{ fontWeight: '700' }}>
            {index + 1}
          </Text>
        </View>
        <Image url={item.meta?.picUrl} style={styles.cover} />
        <View style={styles.infoCol}>
          <Text
            size={14}
            color={isHighlighted ? c.accent : c.text}
            style={{ fontWeight: '600' }}
            numberOfLines={1}
          >
            {item.name}
          </Text>
          <Text size={11} color={c.muted} numberOfLines={1}>
            {item.singer || '未知歌手'}
            {item.meta?.albumName ? ` · ${item.meta.albumName}` : ''}
          </Text>
        </View>
        <TouchableOpacity
          disabled={isFirst}
          accessibilityRole="button"
          accessibilityLabel={`置顶 ${item.name}`}
          onPress={() => onPinTop(index)}
          hitSlop={HIT_SLOP}
          style={[styles.pinBtn, isFirst && { opacity: 0.28 }]}
        >
          <PinTopIcon color={c.muted} />
        </TouchableOpacity>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`按住拖动调整 ${item.name} 顺序`}
          style={styles.dragHandle}
        >
          <DragHandleIcon color={isHighlighted ? c.accent : c.muted} />
        </View>
      </View>
    )
  }
)

export interface MusicReorderViewProps {
  listId: string
  focusMusicId?: string | null
  onClose: () => void
  onSaved?: () => void
}

export default memo(({ listId, focusMusicId, onClose, onSaved }: MusicReorderViewProps) => {
  const c = useFlowColors()
  const flatListRef = useRef<FlatList<LX.Music.MusicInfo>>(null)
  const listContainerRef = useRef<View>(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [items, setItems] = useState<LX.Music.MusicInfo[]>([])
  const originalRef = useRef<LX.Music.MusicInfo[]>([])
  const itemsRef = useRef<LX.Music.MusicInfo[]>([])
  itemsRef.current = items

  const [highlightId, setHighlightId] = useState<string | null>(focusMusicId ?? null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [floatingTop, setFloatingTop] = useState(0)

  const draggingIndexRef = useRef(-1)
  const draggingItemRef = useRef<LX.Music.MusicInfo | null>(null)
  const pointerPageYRef = useRef(0)
  const listLeftPageXRef = useRef(0)
  const listTopPageYRef = useRef(0)
  const listWidthRef = useRef(0)
  const listHeightRef = useRef(0)
  const scrollOffsetRef = useRef(0)
  const autoScrollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    void getListMusics(listId)
      .then((list) => {
        if (!active) return
        const copy = [...list]
        originalRef.current = copy
        setItems(copy)
        setLoading(false)
        if (focusMusicId) {
          const idx = copy.findIndex((m) => m.id === focusMusicId)
          if (idx > 2) {
            setTimeout(() => {
              flatListRef.current?.scrollToIndex({
                index: idx,
                viewPosition: 0.35,
                animated: false,
              })
            }, 60)
          }
        }
      })
      .catch(() => {
        if (!active) return
        setLoading(false)
        toast('读取歌单歌曲失败')
      })
    return () => {
      active = false
    }
  }, [listId, focusMusicId])

  const stopAutoScroll = useCallback(() => {
    if (autoScrollTimerRef.current) {
      clearInterval(autoScrollTimerRef.current)
      autoScrollTimerRef.current = null
    }
  }, [])

  const measureContainer = useCallback(() => {
    listContainerRef.current?.measureInWindow((x, y, w, h) => {
      listLeftPageXRef.current = x
      listTopPageYRef.current = y
      if (w > 0) listWidthRef.current = w
      if (h > 0) listHeightRef.current = h
    })
  }, [])

  useEffect(() => {
    const t = setTimeout(measureContainer, 120)
    return () => {
      clearTimeout(t)
      stopAutoScroll()
    }
  }, [measureContainer, stopAutoScroll])

  const handleCancel = useCallback(() => {
    if (saving) return
    if (!hasOrderChanged(originalRef.current, itemsRef.current)) {
      onClose()
      return
    }
    void confirmDialog({
      message: '排序尚未保存，确定放弃本次调整吗？',
      confirmButtonText: '放弃',
    }).then((confirmed) => {
      if (confirmed) onClose()
    })
  }, [onClose, saving])

  useEffect(() => {
    const onBack = () => {
      handleCancel()
      return true
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack)
    return () => sub.remove()
  }, [handleCancel])

  const handleContainerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      listWidthRef.current = e.nativeEvent.layout.width
      listHeightRef.current = e.nativeEvent.layout.height
      measureContainer()
    },
    [measureContainer]
  )

  const syncDragPosition = useCallback((pageY: number) => {
    const currentIdx = draggingIndexRef.current
    if (currentIdx < 0) return

    const relativeY = pageY - listTopPageYRef.current
    const maxTop = Math.max(0, listHeightRef.current - REORDER_ROW_HEIGHT)
    setFloatingTop(Math.max(0, Math.min(maxTop, relativeY - REORDER_ROW_HEIGHT / 2)))

    const contentY = scrollOffsetRef.current + relativeY
    const targetIdx = computeTargetIndex(contentY, REORDER_ROW_HEIGHT, itemsRef.current.length)
    if (targetIdx !== currentIdx) {
      const next = moveItem(itemsRef.current, currentIdx, targetIdx)
      draggingIndexRef.current = targetIdx
      itemsRef.current = next
      setItems(next)
    }
  }, [])

  const updateAutoScroll = useCallback(
    (pageY: number) => {
      const relativeY = pageY - listTopPageYRef.current
      const h = listHeightRef.current
      let velocity = 0
      if (relativeY < AUTO_SCROLL_EDGE) {
        velocity = -AUTO_SCROLL_STEP
      } else if (h > AUTO_SCROLL_EDGE && relativeY > h - AUTO_SCROLL_EDGE) {
        velocity = AUTO_SCROLL_STEP
      }

      if (velocity === 0) {
        stopAutoScroll()
        return
      }

      if (autoScrollTimerRef.current) return
      autoScrollTimerRef.current = setInterval(() => {
        if (draggingIndexRef.current < 0) {
          stopAutoScroll()
          return
        }
        const curRelY = pointerPageYRef.current - listTopPageYRef.current
        const curH = listHeightRef.current
        let delta = 0
        if (curRelY < AUTO_SCROLL_EDGE) delta = -AUTO_SCROLL_STEP
        else if (curH > AUTO_SCROLL_EDGE && curRelY > curH - AUTO_SCROLL_EDGE) delta = AUTO_SCROLL_STEP
        else {
          stopAutoScroll()
          return
        }
        const maxOffset = Math.max(0, itemsRef.current.length * REORDER_ROW_HEIGHT - curH)
        const nextOffset = Math.max(0, Math.min(maxOffset, scrollOffsetRef.current + delta))
        if (nextOffset === scrollOffsetRef.current) return
        scrollOffsetRef.current = nextOffset
        flatListRef.current?.scrollToOffset({ offset: nextOffset, animated: false })
        syncDragPosition(pointerPageYRef.current)
      }, 22)
    },
    [stopAutoScroll, syncDragPosition]
  )

  const startDragAtPageY = useCallback(
    (pageY: number) => {
      const list = itemsRef.current
      if (!list.length) return
      const relativeY = pageY - listTopPageYRef.current
      const rawIdx = Math.floor((scrollOffsetRef.current + relativeY) / REORDER_ROW_HEIGHT)
      if (rawIdx < 0 || rawIdx >= list.length) return
      const safeIdx = clampIndex(rawIdx, list.length)
      const item = list[safeIdx]
      if (!item) return

      draggingIndexRef.current = safeIdx
      draggingItemRef.current = item
      pointerPageYRef.current = pageY
      setHighlightId(item.id)
      setDraggingId(item.id)

      const maxTop = Math.max(0, listHeightRef.current - REORDER_ROW_HEIGHT)
      setFloatingTop(Math.max(0, Math.min(maxTop, relativeY - REORDER_ROW_HEIGHT / 2)))
    },
    []
  )

  const handleMoveDrag = useCallback(
    (pageY: number) => {
      if (draggingIndexRef.current < 0) return
      pointerPageYRef.current = pageY
      syncDragPosition(pageY)
      updateAutoScroll(pageY)
    },
    [syncDragPosition, updateAutoScroll]
  )

  const handleEndDrag = useCallback(() => {
    stopAutoScroll()
    draggingIndexRef.current = -1
    draggingItemRef.current = null
    setDraggingId(null)
  }, [stopAutoScroll])

  const dragCallbacksRef = useRef({ startDragAtPageY, handleMoveDrag, handleEndDrag })
  dragCallbacksRef.current = { startDragAtPageY, handleMoveDrag, handleEndDrag }

  // Capture touches ONLY in the right drag-handle column on the never-unmounted container,
  // so long-list auto-scrolling never loses touch tracking when rows recycle.
  const containerPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: (evt) => {
          if (!itemsRef.current.length || listWidthRef.current <= 0) return false
          const relX = evt.nativeEvent.pageX - listLeftPageXRef.current
          const relY = evt.nativeEvent.pageY - listTopPageYRef.current
          if (relX < listWidthRef.current - DRAG_HANDLE_ZONE_WIDTH) return false
          const contentY = scrollOffsetRef.current + relY
          return contentY >= 0 && contentY < itemsRef.current.length * REORDER_ROW_HEIGHT
        },
        onMoveShouldSetPanResponderCapture: () => draggingIndexRef.current >= 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          dragCallbacksRef.current.startDragAtPageY(evt.nativeEvent.pageY)
        },
        onPanResponderMove: (evt) => {
          dragCallbacksRef.current.handleMoveDrag(evt.nativeEvent.pageY)
        },
        onPanResponderRelease: () => {
          dragCallbacksRef.current.handleEndDrag()
        },
        onPanResponderTerminate: () => {
          dragCallbacksRef.current.handleEndDrag()
        },
      }),
    []
  )

  const handlePinTop = useCallback((index: number) => {
    if (index <= 0) return
    const target = itemsRef.current[index]
    if (!target) return
    const next = moveItemToTop(itemsRef.current, index)
    itemsRef.current = next
    setItems(next)
    setHighlightId(target.id)
    toast(`已将《${target.name}》置顶`)
  }, [])

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetRef.current = e.nativeEvent.contentOffset.y
  }, [])

  const handleSave = useCallback(async () => {
    if (saving) return
    if (!hasOrderChanged(originalRef.current, itemsRef.current)) {
      onClose()
      return
    }
    setSaving(true)
    try {
      await saveListPosition(listId, 0)
      await overwriteListMusics(listId, [...itemsRef.current])
      toast('歌单排序已保存')
      onSaved?.()
      onClose()
    } catch (err: any) {
      toast(err?.message || '保存排序失败，请重试')
    } finally {
      setSaving(false)
    }
  }, [listId, onClose, onSaved, saving])

  const dirty = hasOrderChanged(originalRef.current, items)
  const draggingItem = draggingId ? draggingItemRef.current : null
  const draggingDisplayIndex = draggingId ? draggingIndexRef.current : -1

  return (
    <View style={[StyleSheet.absoluteFill, styles.container, { backgroundColor: c.bg }]}>
      {/* QQ 音乐风格排序顶栏 */}
      <View style={[styles.header, { backgroundColor: c.glass, borderBottomColor: c.line }]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="取消排序"
          onPress={handleCancel}
          hitSlop={HIT_SLOP}
          style={styles.headerBtn}
        >
          <Text size={14} color={c.muted} style={{ fontWeight: '600' }}>
            取消
          </Text>
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text size={16} color={c.text} style={{ fontWeight: '700' }}>
            调整歌曲顺序
          </Text>
          <Text size={11} color={c.muted}>
            按住右侧 ≡ 上下拖动，或点箭头置顶
          </Text>
        </View>
        <TouchableOpacity
          disabled={saving}
          accessibilityRole="button"
          accessibilityLabel="完成并保存排序"
          onPress={() => {
            void handleSave()
          }}
          hitSlop={HIT_SLOP}
          style={[
            styles.doneBtn,
            { backgroundColor: dirty ? c.accent : c.accentSoft },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={dirty ? c.onAccent : c.accent} />
          ) : (
            <Text
              size={13}
              color={dirty ? c.onAccent : c.accent}
              style={{ fontWeight: '700' }}
            >
              完成
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {/* 可拖拽歌曲列表区 */}
      <View
        ref={listContainerRef}
        onLayout={handleContainerLayout}
        style={styles.listWrap}
        {...containerPanResponder.panHandlers}
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={c.accent} />
            <Text size={12} color={c.muted} style={{ marginTop: 8 }}>
              正在读取歌单歌曲…
            </Text>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.centerBox}>
            <Text size={14} color={c.muted}>
              当前歌单还没有歌曲
            </Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={items}
            keyExtractor={(item) => item.id}
            scrollEnabled={!draggingId}
            removeClippedSubviews={false}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            getItemLayout={(_data, index) => ({
              length: REORDER_ROW_HEIGHT,
              offset: REORDER_ROW_HEIGHT * index,
              index,
            })}
            onScrollToIndexFailed={({ index }) => {
              const offset = Math.max(0, index * REORDER_ROW_HEIGHT)
              scrollOffsetRef.current = offset
              flatListRef.current?.scrollToOffset({ offset, animated: false })
            }}
            extraData={{ draggingId, highlightId }}
            renderItem={({ item, index }) => (
              <ReorderRow
                item={item}
                index={index}
                isDragging={draggingId === item.id}
                isHighlighted={highlightId === item.id}
                isFirst={index === 0}
                onPinTop={handlePinTop}
              />
            )}
          />
        )}

        {/* 悬浮跟手拖拽卡片 */}
        {draggingItem ? (
          <View
            pointerEvents="none"
            style={[
              styles.floatingRow,
              {
                top: floatingTop,
                height: REORDER_ROW_HEIGHT,
                backgroundColor: c.glass,
                borderColor: c.accent,
              },
            ]}
          >
            <View style={styles.indexCol}>
              <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
                {draggingDisplayIndex + 1}
              </Text>
            </View>
            <Image url={draggingItem.meta?.picUrl} style={styles.cover} />
            <View style={styles.infoCol}>
              <Text size={14} color={c.accent} style={{ fontWeight: '700' }} numberOfLines={1}>
                {draggingItem.name}
              </Text>
              <Text size={11} color={c.muted} numberOfLines={1}>
                {draggingItem.singer || '未知歌手'}
              </Text>
            </View>
            <View style={styles.dragHandle}>
              <DragHandleIcon color={c.accent} />
            </View>
          </View>
        ) : null}
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    zIndex: 30,
  },
  header: {
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  headerBtn: {
    minWidth: 52,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  doneBtn: {
    minWidth: 62,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listWrap: {
    flex: 1,
    position: 'relative',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 10,
    paddingRight: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  floatingRow: {
    position: 'absolute',
    left: 8,
    right: 8,
    borderRadius: 14,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 10,
    paddingRight: 4,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    transform: [{ scale: 1.02 }],
  },
  indexCol: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: {
    width: 42,
    height: 42,
    borderRadius: 8,
    marginRight: 10,
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  pinBtn: {
    width: 40,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragHandle: {
    width: 54,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
