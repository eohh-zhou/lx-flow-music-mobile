import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  View,
  TouchableOpacity,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type FlatListProps,
} from 'react-native'

import { Icon } from '@/components/common/Icon'
import Image from '@/components/common/Image'

import { useTheme } from '@/store/theme/hook'
import { useActiveListId, useListFetching, useMyList } from '@/store/list/hook'
import { createStyle } from '@/utils/tools'
import { LIST_SCROLL_POSITION_KEY } from '@/config/constant'
import { getListPosition, saveListPosition } from '@/utils/data'
import { getListMusics, setActiveList } from '@/core/list'
import { pickFirstTrackCover } from '@/utils/accountPlaylists'
import Text from '@/components/common/Text'
import { type Position } from './ListMenu'
import { scaleSizeH } from '@/utils/pixelRatio'
import Loading from '@/components/common/Loading'

type FlatListType = FlatListProps<LX.List.MyListInfo>

const ITEM_HEIGHT = scaleSizeH(56)

const ListItem = memo(
  ({
    item,
    index,
    activeId,
    cover,
    count,
    onPress,
    onShowMenu,
  }: {
    onPress: (item: LX.List.MyListInfo) => void
    index: number
    activeId: string
    cover?: string
    count?: number
    item: LX.List.MyListInfo
    onShowMenu: (
      item: LX.List.MyListInfo,
      index: number,
      position: { x: number; y: number; w: number; h: number }
    ) => void
  }) => {
    const theme = useTheme()
    const moreButtonRef = useRef<TouchableOpacity>(null)
    const fetching = useListFetching(item.id)

    const active = activeId == item.id

    const handleShowMenu = () => {
      if (moreButtonRef.current?.measure) {
        moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
          onShowMenu(item, index, {
            x: Math.ceil(px),
            y: Math.ceil(py),
            w: Math.ceil(width),
            h: Math.ceil(height),
          })
        })
      }
    }

    const handlePress = () => {
      onPress(item)
    }

    return (
      <View
        style={{
          ...styles.listItem,
          height: ITEM_HEIGHT,
          backgroundColor: active ? theme['c-primary-background-active'] : 'transparent',
        }}
      >
        <TouchableOpacity style={styles.listName} onPress={handlePress}>
          <View style={styles.coverWrap}>
            <Image url={cover} style={styles.cover} />
          </View>
          <View style={styles.textWrap}>
            <View style={styles.titleRow}>
              {fetching ? (
                <Loading
                  color={active ? theme['c-primary-font'] : theme['c-font']}
                  style={styles.loading}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={{ flexShrink: 1, fontWeight: active ? '700' : '500' }}
                color={active ? theme['c-primary-font'] : theme['c-font']}
              >
                {item.name}
              </Text>
            </View>
            {count != null ? (
              <Text size={11} numberOfLines={1} color={theme['c-450']}>
                {count} 首歌曲
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleShowMenu} ref={moreButtonRef} style={styles.listMoreBtn}>
          <Icon name="dots-vertical" color={theme['c-350']} size={14} />
        </TouchableOpacity>
      </View>
    )
  },
  (prevProps, nextProps) => {
    const prevActive = prevProps.activeId == prevProps.item.id
    const nextActive = nextProps.activeId == nextProps.item.id
    return !!(
      prevProps.item === nextProps.item &&
      prevProps.index === nextProps.index &&
      prevProps.item.name == nextProps.item.name &&
      prevProps.cover === nextProps.cover &&
      prevProps.count === nextProps.count &&
      prevActive === nextActive
    )
  }
)

export default ({
  onShowMenu,
}: {
  onShowMenu: (info: { listInfo: LX.List.MyListInfo; index: number }, position: Position) => void
}) => {
  const flatListRef = useRef<FlatList>(null)
  const allList = useMyList()
  const activeListId = useActiveListId()
  const [covers, setCovers] = useState<Record<string, string>>({})
  const [counts, setCounts] = useState<Record<string, number>>({})
  const reqIdRef = useRef(0)

  const refreshMeta = useCallback(async () => {
    const seq = ++reqIdRef.current
    try {
      const musicLists = await Promise.all(allList.map((list) => getListMusics(list.id)))
      if (seq !== reqIdRef.current) return
      setCovers(
        Object.fromEntries(
          allList.map((list, idx) => [
            list.id,
            pickFirstTrackCover(musicLists[idx] as unknown as Array<Record<string, any>>),
          ])
        )
      )
      setCounts(Object.fromEntries(allList.map((list, idx) => [list.id, musicLists[idx].length])))
    } catch {
      // Ignore transient read errors
    }
  }, [allList])

  useEffect(() => {
    const update = () => {
      void refreshMeta()
    }
    update()
    global.app_event.on('myListMusicUpdate', update)
    return () => {
      reqIdRef.current += 1
      global.app_event.off('myListMusicUpdate', update)
    }
  }, [refreshMeta])

  const handleToggleList = (item: LX.List.MyListInfo) => {
    global.app_event.changeLoveListVisible(false)
    requestAnimationFrame(() => {
      setActiveList(item.id)
    })
  }

  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    void saveListPosition(LIST_SCROLL_POSITION_KEY, nativeEvent.contentOffset.y)
  }

  const showMenu = (listInfo: LX.List.MyListInfo, index: number, position: Position) => {
    onShowMenu({ listInfo, index }, position)
  }

  useEffect(() => {
    void getListPosition(LIST_SCROLL_POSITION_KEY).then((offset) => {
      flatListRef.current?.scrollToOffset({ offset, animated: false })
    })
  }, [])

  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      key={item.id}
      item={item}
      index={index}
      activeId={activeListId}
      cover={covers[item.id]}
      count={counts[item.id]}
      onPress={handleToggleList}
      onShowMenu={showMenu}
    />
  )
  const getkey: FlatListType['keyExtractor'] = (item) => item.id
  const getItemLayout: FlatListType['getItemLayout'] = (data, index) => {
    return { length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index, index }
  }

  return (
    <FlatList
      ref={flatListRef}
      onScroll={handleScroll}
      style={styles.container}
      data={allList}
      extraData={{ activeListId, covers, counts }}
      maxToRenderPerBatch={9}
      windowSize={9}
      removeClippedSubviews={false}
      initialNumToRender={18}
      renderItem={renderItem}
      keyExtractor={getkey}
      getItemLayout={getItemLayout}
    />
  )
}

const styles = createStyle({
  container: {
    flexShrink: 1,
    flexGrow: 0,
  },
  listItem: {
    height: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 4,
    paddingLeft: 10,
  },
  coverWrap: {
    marginRight: 10,
  },
  cover: {
    width: 38,
    height: 38,
    borderRadius: 8,
  },
  textWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  loading: {
    marginRight: 2,
  },
  listName: {
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    flexGrow: 1,
    flexShrink: 1,
  },
  listMoreBtn: {
    height: '100%',
    width: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
})
