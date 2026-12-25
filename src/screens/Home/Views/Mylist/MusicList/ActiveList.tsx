import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { TouchableOpacity } from 'react-native'

import { Icon } from '@/components/common/Icon'
import { BorderWidths } from '@/theme'
import { useTheme } from '@/store/theme/hook'
import { useActiveListId, useListFetching, useMyList } from '@/store/list/hook'
import listState from '@/store/list/state'
import { createStyle } from '@/utils/tools'
import { getListPrevSelectId } from '@/utils/data'
import { setActiveList } from '@/core/list'
import Text from '@/components/common/Text'
import { LIST_IDS } from '@/config/constant'
import Loading from '@/components/common/Loading'
import { useSettingValue } from '@/store/setting/hook'
import musicSdk from '@/utils/musicSdk'
import { handleSync } from '../MyList/listAction'

export interface ActiveListProps {
  onShowSearchBar: () => void
  onScrollToTop: () => void
  showCover: boolean
  onToggleView: () => void
  onStartReorder?: () => void
}
export interface ActiveListType {
  setVisibleBar: (visible: boolean) => void
}

export default forwardRef<ActiveListType, ActiveListProps>(
  ({ onShowSearchBar, onScrollToTop, showCover, onToggleView, onStartReorder }, ref) => {
    const theme = useTheme()
    const currentListId = useActiveListId()
    const allList = useMyList()
    const fetching = useListFetching(currentListId)
    const langId = useSettingValue('common.langId')
    const currentUserList = useMemo(() => {
      if (
        currentListId === LIST_IDS.TEMP ||
        currentListId === LIST_IDS.DEFAULT ||
        currentListId === LIST_IDS.LOVE
      ) {
        return null
      }
      return (allList.find((l) => l.id === currentListId) as LX.List.UserListInfo | undefined) ?? null
    }, [allList, currentListId])
    const canSyncSourceList = Boolean(
      currentUserList?.source &&
        currentUserList?.sourceListId &&
        musicSdk[currentUserList.source]?.songList
    )
    const currentListName = useMemo(() => {
      switch (currentListId) {
        case LIST_IDS.TEMP:
          return global.i18n.t('list_name_temp')
        case LIST_IDS.DEFAULT:
          return global.i18n.t('list_name_default')
        case LIST_IDS.LOVE:
          return global.i18n.t('list_name_love')
        default:
          return currentUserList?.name ?? listState.allList.find((l) => l.id === currentListId)?.name ?? ''
      }
    }, [currentListId, currentUserList, langId])
    const [visibleBar, setVisibleBar] = useState(true)

    useImperativeHandle(ref, () => ({
      setVisibleBar(visible) {
        setVisibleBar(visible)
      },
    }))

    const showList = () => {
      global.app_event.changeLoveListVisible(true)
    }

    useEffect(() => {
      if (listState.activeListId) return
      void getListPrevSelectId().then((id) => {
        if (!listState.activeListId && id) setActiveList(id)
      })
    }, [])

    return (
      <TouchableOpacity
        onPress={showList}
        onLongPress={onScrollToTop}
        style={{
          ...styles.currentList,
          opacity: visibleBar ? 1 : 0,
          borderBottomColor: theme['c-border-background'],
        }}
      >
        <Icon
          style={styles.currentListIcon}
          color={theme['c-button-font']}
          name="chevron-right"
          size={16}
        />
        {fetching ? <Loading color={theme['c-button-font']} style={styles.loading} /> : null}
        <Text size={18} style={[styles.currentListText, { fontWeight: '700' }]} numberOfLines={1} color={theme['c-button-font']}>
          {currentListName}
        </Text>
        {canSyncSourceList && currentUserList ? (
          <TouchableOpacity
            disabled={fetching}
            accessibilityRole="button"
            accessibilityLabel="从原平台同步更新此歌单"
            style={[styles.currentListBtns, fetching && { opacity: 0.45 }]}
            onPress={() => handleSync(currentUserList)}
          >
            <Icon color={theme['c-button-font']} name="available_updates" size={16} />
          </TouchableOpacity>
        ) : null}
        {onStartReorder ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="拖动调整歌曲排序"
            style={styles.currentListBtns}
            onPress={onStartReorder}
          >
            <Icon color={theme['c-button-font']} name="slider" size={16} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="切换歌曲列表布局" style={styles.currentListBtns} onPress={onToggleView}>
          <Icon color={theme['c-button-font']} name={showCover ? 'menu' : 'album'} />
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="搜索当前歌单" style={styles.currentListBtns} onPress={onShowSearchBar}>
          <Icon color={theme['c-button-font']} name="search-2" />
        </TouchableOpacity>
      </TouchableOpacity>
    )
  }
)

const styles = createStyle({
  currentList: {
    flexDirection: 'row',
    paddingRight: 2,
    height: 52,
    alignItems: 'center',
    borderBottomWidth: BorderWidths.normal,
    // backgroundColor: 'rgba(0,0,0,0.2)',
  },
  currentListIcon: {
    paddingLeft: 15,
    paddingRight: 10,
    // paddingTop: 10,
    // paddingBottom: 0,
  },
  currentListText: {
    flex: 1,
    // minWidth: 70,
    // paddingLeft: 10,
    paddingRight: 10,
    // paddingTop: 10,
    // paddingBottom: 10,
  },
  loading: {
    marginRight: 5,
  },
  currentListBtns: {
    width: 46,
    justifyContent: 'center',
    alignItems: 'center',
    height: '100%',
    // backgroundColor: 'rgba(0,0,0,0.2)',
  },
})
