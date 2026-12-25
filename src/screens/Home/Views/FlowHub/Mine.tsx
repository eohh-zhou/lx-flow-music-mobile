import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BackHandler, Image as RNImage, ScrollView, StatusBar as RNStatusBar, StyleSheet, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import FlowIcon from '@/components/common/FlowIcon'
import { Icon } from '@/components/common/Icon'
import Menu, { type Menus, type MenuType, type Position } from '@/components/common/Menu'
import { useFlowColors } from '@/theme/flow'
import { useTheme } from '@/store/theme/hook'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useWyFollowedArtists, useWySubscribedAlbums } from '@/store/user/hook'
import { setNavActiveId } from '@/core/common'
import { setActiveList } from '@/core/list'
import { openSettingSection } from '@/core/flowNavigation'
import { getListeningStats, initListeningStats, onListeningStats } from '@/core/player/listeningStats'
import { useUserProfile } from '@/core/userProfile'
import { getCachedAccountPlaylists } from '@/utils/accountPlaylists'
import musicSdk from '@/utils/musicSdk'
import { scaleSizeW } from '@/utils/pixelRatio'
import commonState from '@/store/common/state'
import { COMPONENT_IDS } from '@/config/constant'
import { getStatusBarStyle, setScreenStatusBarStyle } from '@/navigation/utils'
import { type ListInfoItem } from '@/store/songlist/state'
import SonglistDetail from '../../../SonglistDetail'
import ListNameEdit, { type ListNameEditType } from '../Mylist/MyList/ListNameEdit'
import { handleRemove as handleRemoveUserList, handleSync as handleSyncUserList } from '../Mylist/MyList/listAction'
import AccountPlaylistSection from './AccountPlaylistSection'
import MineBackdrop from './MineBackdrop'
import MinePlaylistSearchModal from './MinePlaylistSearchModal'
import ProfileEditModal from './ProfileEditModal'
import useLibrarySnapshot from './useLibrarySnapshot'

type MainTab = 'music' | 'online' | 'tools'
type LocalFilter = 'all' | 'own'

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }
const MINE_MENU_WIDTH = scaleSizeW(126)

const MinePlaylistRow = ({
  list,
  covers,
  count,
  textColor,
  mutedColor,
  onOpen,
  onShowMenu,
}: {
  list: LX.List.MyListInfo
  covers: Record<string, string>
  count?: number
  textColor: string
  mutedColor: string
  onOpen: (id: string) => void
  onShowMenu: (listInfo: LX.List.UserListInfo, position: Position) => void
}) => {
  const isCustom = list.id !== 'default' && list.id !== 'love'
  const moreBtnRef = useRef<TouchableOpacity>(null)

  const handleOpenMenu = () => {
    if (!isCustom) return
    const userList = list as LX.List.UserListInfo
    if (moreBtnRef.current?.measure) {
      moreBtnRef.current.measure((_fx, _fy, width, height, px, py) => {
        onShowMenu(userList, {
          x: Math.ceil(px),
          y: Math.ceil(py),
          w: Math.ceil(width),
          h: Math.ceil(height),
        })
      })
    }
  }

  return (
    <View style={mineStyles.playlistRowWrap}>
      <TouchableOpacity
        activeOpacity={0.72}
        accessibilityRole="button"
        onPress={() => onOpen(list.id)}
        onLongPress={isCustom ? handleOpenMenu : undefined}
        style={mineStyles.playlistRowMain}
      >
        <Image url={covers[list.id]} style={mineStyles.playlistCover} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text size={15} color={textColor} style={{ fontWeight: '600' }} numberOfLines={1}>
            {list.name}
          </Text>
          <Text size={12} color={mutedColor} numberOfLines={1}>
            {count == null ? '正在读取…' : `${count}首`}
          </Text>
        </View>
      </TouchableOpacity>
      {isCustom ? (
        <TouchableOpacity
          ref={moreBtnRef}
          activeOpacity={0.7}
          hitSlop={HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={`管理歌单 ${list.name}`}
          onPress={handleOpenMenu}
          style={mineStyles.playlistMoreBtn}
        >
          <Icon name="dots-vertical" rawSize={17} color={mutedColor} />
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          activeOpacity={0.72}
          onPress={() => onOpen(list.id)}
          style={mineStyles.playlistMoreBtn}
        >
          <Icon name="chevron-right" rawSize={15} color={mutedColor} />
        </TouchableOpacity>
      )}
    </View>
  )
}

export default () => {
  const theme = useTheme()
  const c = useFlowColors()
  const activeNavId = useNavActiveId()
  const statusbarHeight = useStatusbarHeight()
  const profile = useUserProfile()
  const { lists, songsByListId, counts, covers, localTracks, error, refresh } = useLibrarySnapshot()
  const followedArtists = useWyFollowedArtists()
  const subscribedAlbums = useWySubscribedAlbums()
  const wyCookie = useSettingValue('common.wy_cookie')
  const txCookie = useSettingValue('common.tx_cookie')
  const wyOn = Boolean(wyCookie && wyCookie.trim().length > 10)
  const txOn = Boolean(txCookie && txCookie.trim().length > 10)

  const createRef = useRef<ListNameEditType>(null)
  const playlistMenuRef = useRef<MenuType>(null)
  const menuListRef = useRef<LX.List.UserListInfo | null>(null)
  const [playlistMenuVisible, setPlaylistMenuVisible] = useState(false)
  const [playlistMenus, setPlaylistMenus] = useState<Menus>([])
  const [mainTab, setMainTab] = useState<MainTab>('music')
  const [localFilter, setLocalFilter] = useState<LocalFilter>('all')
  const [playlistsExpanded, setPlaylistsExpanded] = useState(true)
  const [editVisible, setEditVisible] = useState(false)
  const [searchVisible, setSearchVisible] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [statsTick, setStatsTick] = useState(0)
  const [selectedPlaylist, setSelectedPlaylist] = useState<ListInfoItem | null>(null)
  const selectedRef = useRef<ListInfoItem | null>(null)
  selectedRef.current = selectedPlaylist

  useEffect(() => {
    void initListeningStats().then(() => setStatsTick((t) => t + 1)).catch(() => {})
    return onListeningStats(() => setStatsTick((t) => t + 1))
  }, [])

  const totalHoursText = useMemo(() => {
    const ledger = getListeningStats()
    const totalSec = Object.values(ledger).reduce((sum, day) => sum + (day?.seconds ?? 0), 0)
    const hours = totalSec / 3600
    return hours >= 100 ? String(Math.round(hours)) : hours.toFixed(1)
  }, [statsTick])

  const ownLists = useMemo(
    () => lists.filter((list) => list.id !== 'default' && list.id !== 'love'),
    [lists]
  )
  const orderedLocalLists = useMemo(() => {
    const loveList = lists.find((list) => list.id === 'love')
    const defaultList = lists.find((list) => list.id === 'default')
    return [
      ...ownLists,
      ...(loveList ? [loveList] : []),
      ...(defaultList ? [defaultList] : []),
    ]
  }, [lists, ownLists])

  const visibleLocalLists = localFilter === 'own' ? ownLists : orderedLocalLists
  const fallbackAvatar = useMemo(() => {
    for (const item of orderedLocalLists) {
      if (covers[item.id]) return covers[item.id]
    }
    return ''
  }, [orderedLocalLists, covers])

  const customAvatarUri = useMemo(() => {
    const p = profile.avatarPath.trim()
    if (!p) return ''
    return p.startsWith('/') ? `file://${p}` : p
  }, [profile.avatarPath])

  useEffect(() => {
    setAvatarFailed(false)
  }, [customAvatarUri])

  const statusBarStateRef = useRef({ activeNavId, selectedPlaylist, searchVisible, dark: c.dark })
  statusBarStateRef.current = { activeNavId, selectedPlaylist, searchVisible, dark: c.dark }

  const applyMineStatusBar = useCallback(() => {
    const s = statusBarStateRef.current
    if (s.activeNavId !== 'nav_mine' || commonState.componentIds.length > 1) return
    const homeId = commonState.componentIds.find((item) => item.name === COMPONENT_IDS.home)?.id
    const nativeStyle = (s.selectedPlaylist || s.searchVisible) ? getStatusBarStyle(s.dark) : 'light'
    setScreenStatusBarStyle(homeId, nativeStyle)
    RNStatusBar.setBarStyle(nativeStyle === 'light' ? 'light-content' : 'dark-content', true)
  }, [])

  useEffect(() => {
    applyMineStatusBar()
  }, [activeNavId, selectedPlaylist, searchVisible, c.dark, applyMineStatusBar])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const handleComponentIdsUpdated = (ids: typeof commonState.componentIds) => {
      if (ids.length === 1 && statusBarStateRef.current.activeNavId === 'nav_mine') {
        applyMineStatusBar()
        if (timer) clearTimeout(timer)
        timer = setTimeout(applyMineStatusBar, 360)
      }
    }
    global.state_event.on('componentIdsUpdated', handleComponentIdsUpdated)
    return () => {
      if (timer) clearTimeout(timer)
      global.state_event.off('componentIdsUpdated', handleComponentIdsUpdated)
    }
  }, [applyMineStatusBar])

  const displayAvatar = (!avatarFailed && customAvatarUri) ? customAvatarUri : fallbackAvatar
  const sheetBg = c.dark ? c.surface : '#FFFFFF'
  const platformBadge =
    txOn && wyOn ? 'QQ · 网易云' : txOn ? 'QQ 音乐' : wyOn ? '网易云' : 'LX Flow'

  const cachedOnlinePlaylists = useMemo(() => {
    if (!searchVisible) return []
    const tx = txOn ? getCachedAccountPlaylists('tx', txCookie.trim()) ?? [] : []
    const wy = wyOn ? getCachedAccountPlaylists('wy', wyCookie.trim()) ?? [] : []
    return [...tx, ...wy]
  }, [searchVisible, txOn, wyOn, txCookie, wyCookie])

  const openList = (id: string) => {
    setActiveList(id)
    setNavActiveId('nav_love')
  }

  const handleShowPlaylistMenu = useCallback(
    (listInfo: LX.List.UserListInfo, position: Position) => {
      menuListRef.current = listInfo
      const canSync = Boolean(
        listInfo.source && listInfo.sourceListId && musicSdk[listInfo.source]?.songList
      )
      const nextMenus: Menus = [
        ...(canSync ? [{ action: 'sync', label: '更新歌单' }] : []),
        { action: 'rename', label: '重命名' },
        { action: 'remove', label: '删除歌单' },
      ]
      setPlaylistMenus(nextMenus)
      if (playlistMenuVisible) {
        requestAnimationFrame(() => {
          playlistMenuRef.current?.show(position)
        })
      } else {
        setPlaylistMenuVisible(true)
        requestAnimationFrame(() => {
          playlistMenuRef.current?.show(position)
        })
      }
    },
    [playlistMenuVisible]
  )

  const handlePlaylistMenuPress = useCallback(({ action }: Menus[number]) => {
    const target = menuListRef.current
    if (!target) return
    switch (action) {
      case 'sync':
        handleSyncUserList(target)
        break
      case 'rename':
        createRef.current?.show(target)
        break
      case 'remove':
        handleRemoveUserList(target)
        break
      default:
        break
    }
  }, [])

  const handleOpenPlaylist = useCallback((info: ListInfoItem) => {
    setSelectedPlaylist(info)
  }, [])

  const handleCloseDetail = useCallback(() => {
    setSelectedPlaylist(null)
  }, [])

  useEffect(() => {
    const onBackPress = () => {
      if (!selectedRef.current) return false
      if (commonState.componentIds.length > 1) return false
      if (commonState.navActiveId !== 'nav_mine') return false
      setSelectedPlaylist(null)
      return true
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress)
    return () => sub.remove()
  }, [])

  return (
    <View style={{ flex: 1, backgroundColor: sheetBg }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        bounces={false}
        contentContainerStyle={mineStyles.scrollContent}
      >
        {/* 网易云新版风格：全屏沉浸式顶部背景 + 居中头像/昵称/数据 + 半透明暗色快捷条 */}
        <View style={[mineStyles.heroWrap, { paddingTop: statusbarHeight + 6 }]}>
          <MineBackdrop bgPath={profile.bgPath} bgPreset={profile.bgPreset} />

          {/* 顶部悬浮功能栏 */}
          <View style={mineStyles.topBar}>
            <TouchableOpacity
              activeOpacity={0.75}
              hitSlop={HIT_SLOP}
              accessibilityRole="button"
              accessibilityLabel="打开侧边菜单"
              onPress={() => global.app_event.changeMenuVisible(true)}
              style={mineStyles.topIconBtn}
            >
              <Icon name="menu" rawSize={21} color="#FFFFFF" />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.78}
              hitSlop={HIT_SLOP}
              accessibilityRole="button"
              accessibilityLabel="编辑个人状态"
              onPress={() => setEditVisible(true)}
              style={mineStyles.statusChip}
            >
              <Text size={12} color="rgba(255,255,255,0.88)" numberOfLines={1}>
                {profile.statusText ? profile.statusText : '+ 添加状态'}
              </Text>
            </TouchableOpacity>

            <View style={mineStyles.topRight}>
              <TouchableOpacity
                activeOpacity={0.75}
                hitSlop={HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="在我的歌单中搜索"
                onPress={() => setSearchVisible(true)}
                style={mineStyles.topIconBtn}
              >
                <Icon name="search-2" rawSize={20} color="#FFFFFF" />
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                hitSlop={HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="设置"
                onPress={() => openSettingSection()}
                style={mineStyles.topIconBtn}
              >
                <Icon name="dots-vertical" rawSize={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>

          {/* 居中圆形头像（点击可更换头像与装扮） */}
          <View style={mineStyles.identityCenter}>
            <TouchableOpacity
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="更换头像与装扮主页"
              onPress={() => setEditVisible(true)}
              style={mineStyles.avatarOuter}
            >
              {displayAvatar ? (
                displayAvatar.startsWith('file://') || displayAvatar.startsWith('content://') ? (
                  <RNImage
                    source={{ uri: displayAvatar }}
                    style={mineStyles.avatarImg}
                    resizeMode="cover"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <Image
                    url={displayAvatar}
                    style={mineStyles.avatarImg}
                    onError={() => setAvatarFailed(true)}
                  />
                )
              ) : (
                <View style={mineStyles.avatarPlaceholder}>
                  <FlowIcon name="album" size={32} color="rgba(255,255,255,0.88)" />
                </View>
              )}
            </TouchableOpacity>

            {/* 居中昵称（点击可编辑主页资料） */}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setEditVisible(true)}
              style={mineStyles.nameRow}
            >
              <Text size={20} color="#FFFFFF" style={mineStyles.nickname} numberOfLines={1}>
                {profile.nickname}
              </Text>
            </TouchableOpacity>

            {/* 居中单行轻数据栏（均支持直接点进对应页） */}
            <View style={mineStyles.metaRow}>
              <TouchableOpacity
                hitSlop={HIT_SLOP}
                onPress={() => setNavActiveId('nav_followed_artists')}
                style={mineStyles.metaItem}
              >
                <Text size={13} color="#FFFFFF" style={mineStyles.metaNum}>
                  {followedArtists.length}
                </Text>
                <Text size={12} color="rgba(255,255,255,0.74)">
                  关注
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                hitSlop={HIT_SLOP}
                onPress={() => setNavActiveId('nav_subscribed_albums')}
                style={mineStyles.metaItem}
              >
                <Text size={13} color="#FFFFFF" style={mineStyles.metaNum}>
                  {subscribedAlbums.length}
                </Text>
                <Text size={12} color="rgba(255,255,255,0.74)">
                  专辑
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                hitSlop={HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="打开我的歌单"
                onPress={() => openList(orderedLocalLists[0]?.id || 'love')}
                style={mineStyles.metaItem}
              >
                <Text size={13} color="#FFFFFF" style={mineStyles.metaNum}>
                  {orderedLocalLists.length}
                </Text>
                <Text size={12} color="rgba(255,255,255,0.74)">
                  歌单
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                hitSlop={HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="打开听歌档案"
                onPress={() => setNavActiveId('nav_listening')}
                style={mineStyles.metaItem}
              >
                <Text size={13} color="#FFFFFF" style={mineStyles.metaNum}>
                  {totalHoursText}
                </Text>
                <Text size={12} color="rgba(255,255,255,0.74)">
                  小时
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 网易云新版标志性：底部暗色毛玻璃快捷胶囊条（最近 / 本地 / 同步 / 装扮 / 更多） */}
          <View style={mineStyles.heroPills}>
            {([
              { title: '最近', icon: 'music_time', onPress: () => setNavActiveId('nav_play_history') },
              { title: '本地', icon: 'sd-card', onPress: () => setNavActiveId('nav_local') },
              { title: '同步', icon: 'share', onPress: () => openSettingSection('sync') },
              { title: '装扮', icon: 'svg:dress', onPress: () => setEditVisible(true) },
            ] as const).map((item) => (
              <TouchableOpacity
                key={item.title}
                activeOpacity={0.78}
                accessibilityRole="button"
                onPress={item.onPress}
                style={mineStyles.heroPillBtn}
              >
                <FlowIcon name={item.icon} size={14} color="rgba(255,255,255,0.92)" />
                <Text size={12} color="#FFFFFF" style={{ fontWeight: '500' }}>
                  {item.title}
                </Text>
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityLabel="更多工具"
              onPress={() => setMainTab((prev) => (prev === 'tools' ? 'music' : 'tools'))}
              style={mineStyles.heroMoreBtn}
            >
              <FlowIcon name="svg:grid-more" size={14} color="rgba(255,255,255,0.92)" />
            </TouchableOpacity>
          </View>
        </View>

        {/* 向上叠压的大圆角白色主体面板（完全贴合网易云新版结构） */}
        <View style={[mineStyles.sheet, { backgroundColor: sheetBg }]}>
          {/* 居中主标签栏：音乐 | 在线歌单 | 工具 */}
          <View style={[mineStyles.mainTabBar, { borderBottomColor: c.line }]}>
            {([
              ['music', '音乐'],
              ['online', '在线歌单'],
              ['tools', '工具'],
            ] as const).map(([tabId, label]) => {
              const active = mainTab === tabId
              return (
                <TouchableOpacity
                  key={tabId}
                  activeOpacity={0.75}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setMainTab(tabId)}
                  style={mineStyles.mainTabItem}
                >
                  <Text
                    size={16}
                    color={active ? c.text : c.muted}
                    style={{ fontWeight: active ? '700' : '500' }}
                  >
                    {label}
                  </Text>
                  <View
                    style={[
                      mineStyles.mainTabBarLine,
                      { backgroundColor: active ? c.text : 'transparent' },
                    ]}
                  />
                </TouchableOpacity>
              )
            })}
          </View>

          {error && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => {
                void refresh()
              }}
              style={mineStyles.errorRetry}
            >
              <Text size={13} color={c.accent}>
                曲库读取失败，点击重试
              </Text>
            </TouchableOpacity>
          )}

          {mainTab === 'music' ? (
            <View style={mineStyles.musicPane}>
              {/* 次级筛选行（仿 近期 / 创建⁷ / 收藏⁵⁵ / 专辑⁹ 排版 + 右侧新建与收起） */}
              <View style={mineStyles.subTabRow}>
                <View style={mineStyles.subTabsLeft}>
                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => {
                      setLocalFilter('all')
                      setPlaylistsExpanded(true)
                    }}
                    style={mineStyles.subTabBtn}
                  >
                    <Text
                      size={14}
                      color={localFilter === 'all' ? c.text : c.muted}
                      style={{ fontWeight: localFilter === 'all' ? '700' : '500' }}
                    >
                      全部
                    </Text>
                    <Text
                      size={10}
                      color={localFilter === 'all' ? c.text : c.muted}
                      style={mineStyles.supNum}
                    >
                      {orderedLocalLists.length}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => {
                      setLocalFilter('own')
                      setPlaylistsExpanded(true)
                    }}
                    style={mineStyles.subTabBtn}
                  >
                    <Text
                      size={14}
                      color={localFilter === 'own' ? c.text : c.muted}
                      style={{ fontWeight: localFilter === 'own' ? '700' : '500' }}
                    >
                      创建
                    </Text>
                    <Text
                      size={10}
                      color={localFilter === 'own' ? c.text : c.muted}
                      style={mineStyles.supNum}
                    >
                      {ownLists.length}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => setNavActiveId('nav_local')}
                    style={mineStyles.subTabBtn}
                  >
                    <Text size={14} color={c.muted} style={{ fontWeight: '500' }}>
                      本地
                    </Text>
                    <Text size={10} color={c.muted} style={mineStyles.supNum}>
                      {localTracks.length}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    onPress={() => setNavActiveId('nav_subscribed_albums')}
                    style={mineStyles.subTabBtn}
                  >
                    <Text size={14} color={c.muted} style={{ fontWeight: '500' }}>
                      专辑
                    </Text>
                    <Text size={10} color={c.muted} style={mineStyles.supNum}>
                      {subscribedAlbums.length}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={mineStyles.subTabsRight}>
                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel="新建歌单"
                    onPress={() => createRef.current?.showCreate(0)}
                    style={mineStyles.subActionIcon}
                  >
                    <Icon name="add-music" rawSize={17} color={c.muted} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    hitSlop={HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel={playlistsExpanded ? '收起歌单列表' : '展开歌单列表'}
                    accessibilityState={{ expanded: playlistsExpanded }}
                    onPress={() => setPlaylistsExpanded((prev) => !prev)}
                    style={mineStyles.subActionIcon}
                  >
                    <View style={{ transform: [{ rotate: playlistsExpanded ? '90deg' : '0deg' }] }}>
                      <Icon name="chevron-right" rawSize={16} color={c.muted} />
                    </View>
                  </TouchableOpacity>
                </View>
              </View>

              {/* 纯净歌单列表（无多余套娃边框，大圆角首曲专辑图） */}
              {playlistsExpanded ? (
                visibleLocalLists.length ? (
                  <View style={mineStyles.playlistList}>
                    {visibleLocalLists.map((list) => (
                      <MinePlaylistRow
                        key={list.id}
                        list={list}
                        covers={covers}
                        count={counts[list.id]}
                        textColor={c.text}
                        mutedColor={c.muted}
                        onOpen={openList}
                        onShowMenu={handleShowPlaylistMenu}
                      />
                    ))}

                    {localFilter === 'all' && ownLists.length === 0 ? (
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={() => createRef.current?.showCreate(0)}
                        style={mineStyles.createInlineRow}
                      >
                        <View style={[mineStyles.createInlineCover, { backgroundColor: c.card }]}>
                          <Text size={22} color={c.muted} style={{ fontWeight: '400', lineHeight: 24 }}>
                            +
                          </Text>
                        </View>
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text size={15} color={c.text} style={{ fontWeight: '500' }}>
                            新建歌单
                          </Text>
                          <Text size={12} color={c.muted}>
                            创建你的专属分类歌单
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : (
                  <View style={mineStyles.emptyBox}>
                    <Text size={14} color={c.text} style={{ fontWeight: '600' }}>
                      还没有自建歌单
                    </Text>
                    <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                      点下方按钮建一个新歌单，或切到「在线歌单」查看 QQ / 网易云歌单。
                    </Text>
                    <TouchableOpacity
                      onPress={() => createRef.current?.showCreate(0)}
                      style={[mineStyles.emptyBtn, { backgroundColor: c.accent }]}
                    >
                      <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                        + 立即新建歌单
                      </Text>
                    </TouchableOpacity>
                  </View>
                )
              ) : null}
            </View>
          ) : mainTab === 'online' ? (
            <View style={mineStyles.onlinePane}>
              <AccountPlaylistSection onOpenPlaylist={handleOpenPlaylist} />
            </View>
          ) : (
            <View style={mineStyles.toolsPane}>
              {[
                {
                  title: '听歌档案',
                  detail: `累计收听 ${totalHoursText} 小时 · 查看趋势与海报`,
                  icon: 'svg:chart',
                  onPress: () => setNavActiveId('nav_listening'),
                },
                {
                  title: '装扮与个人资料',
                  detail: '自定义头像、主页背景图、昵称与状态',
                  icon: 'svg:dress',
                  onPress: () => setEditVisible(true),
                },
                {
                  title: '音源与平台账号',
                  detail: txOn || wyOn ? `已连接 ${platformBadge}` : '登录 QQ 音乐 / 网易云同步歌单',
                  icon: 'slider',
                  onPress: () => openSettingSection('services'),
                },
                {
                  title: '云同步',
                  detail: 'WebDAV 与多端曲库同步',
                  icon: 'share',
                  onPress: () => openSettingSection('sync'),
                },
                {
                  title: '备份与恢复',
                  detail: '导出或恢复本地歌单与配置',
                  icon: 'sd-card',
                  onPress: () => openSettingSection('backup'),
                },
                {
                  title: '存储与缓存清理',
                  detail: '查看缓存空间并安全清理',
                  icon: 'svg:trash',
                  onPress: () => openSettingSection('other'),
                },
                {
                  title: '全部设置',
                  detail: '播放、外观、下载与常规设置',
                  icon: 'setting',
                  onPress: () => openSettingSection(),
                },
              ].map((item, idx) => (
                <TouchableOpacity
                  key={item.title}
                  activeOpacity={0.74}
                  accessibilityRole="button"
                  onPress={item.onPress}
                  style={[
                    mineStyles.toolRow,
                    idx > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
                  ]}
                >
                  <View style={[mineStyles.toolIconBox, { backgroundColor: c.tint }]}>
                    <FlowIcon name={item.icon} size={18} color={c.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text size={11} color={c.muted} numberOfLines={1}>
                      {item.detail}
                    </Text>
                  </View>
                  <Icon name="chevron-right" rawSize={15} color={c.muted} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <ListNameEdit ref={createRef} />
      {playlistMenuVisible ? (
        <Menu
          ref={playlistMenuRef}
          menus={playlistMenus}
          onPress={handlePlaylistMenuPress}
          width={MINE_MENU_WIDTH}
        />
      ) : null}
      <ProfileEditModal
        visible={editVisible}
        profile={profile}
        fallbackAvatar={fallbackAvatar}
        onClose={() => setEditVisible(false)}
      />
      <MinePlaylistSearchModal
        visible={searchVisible}
        localLists={orderedLocalLists}
        songsByListId={songsByListId}
        covers={covers}
        onlinePlaylists={cachedOnlinePlaylists}
        onClose={() => setSearchVisible(false)}
        onOpenLocalPlaylist={openList}
        onOpenOnlinePlaylist={handleOpenPlaylist}
      />

      {selectedPlaylist ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme['c-content-background'], paddingTop: statusbarHeight },
          ]}
        >
          <SonglistDetail info={selectedPlaylist} onBack={handleCloseDetail} initialScrollToInfo={null} />
        </View>
      ) : null}
    </View>
  )
}

const mineStyles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 28,
  },
  heroWrap: {
    width: '100%',
    paddingBottom: 26,
    overflow: 'hidden',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    minHeight: 44,
  },
  topIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusChip: {
    maxWidth: '52%',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  identityCenter: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 18,
    paddingHorizontal: 24,
  },
  avatarOuter: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 2.5,
    borderColor: 'rgba(255,255,255,0.88)',
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  avatarPlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  nickname: {
    fontWeight: '700',
    maxWidth: 260,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
    marginTop: 12,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  metaNum: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroPills: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  heroPillBtn: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  heroMoreBtn: {
    width: 38,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheet: {
    flex: 1,
    marginTop: -10,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    minHeight: 460,
  },
  mainTabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 24,
    paddingTop: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mainTabItem: {
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 9,
  },
  mainTabBarLine: {
    width: 24,
    height: 2.5,
    borderRadius: 2,
  },
  errorRetry: {
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  musicPane: {
    paddingTop: 12,
  },
  subTabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  subTabsLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  subTabBtn: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 2,
    paddingVertical: 4,
  },
  supNum: {
    marginTop: -2,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  subTabsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  subActionIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistList: {
    paddingHorizontal: 18,
    paddingTop: 2,
  },
  playlistRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  playlistRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingVertical: 9,
  },
  playlistMoreBtn: {
    width: 38,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -8,
  },
  playlistCover: {
    width: 54,
    height: 54,
    borderRadius: 10,
  },
  createInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingVertical: 9,
  },
  createInlineCover: {
    width: 54,
    height: 54,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyBtn: {
    minHeight: 38,
    paddingHorizontal: 18,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  onlinePane: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  toolsPane: {
    paddingHorizontal: 18,
    paddingTop: 6,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
  },
  toolIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
