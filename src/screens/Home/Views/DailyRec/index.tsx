import { memo, useRef, useState, useCallback, useEffect, useMemo } from 'react'
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  PanResponder,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import PlayingIcon from '@/components/common/PlayingIcon'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import { createStyle, toast } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useFlowColors } from '@/theme/flow'
import PagerView, { type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import RecPlaylists from './RecPlaylists'
import RecSongs from './RecSongs'
import StylizedModal, { type StylizedSelection, loadStylizedSelection } from './StylizedModal'
import SonglistDetail from '../../../SonglistDetail'
import { type ListInfoItem } from '@/store/songlist/state'
import commonState from '@/store/common/state'
import { NAV_MENUS } from '@/config/constant'
import { useSettingValue } from '@/store/setting/hook'
import { useNavActiveId } from '@/store/common/hook'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { setNavActiveId } from '@/core/common'
import { playOnlineList } from '@/core/list'
import { addTempPlayList } from '@/core/player/tempPlayList'
import txSdk from '@/utils/musicSdk/tx'
import { toNewMusicInfo } from '@/utils'

type PlatformTab = 'wy' | 'tx'

const QQDailyPanel = memo(() => {
  const c = useFlowColors()
  const txCookie = useSettingValue('common.tx_cookie')
  const isQQLoggedIn = Boolean(txCookie && txCookie.trim().length > 10)
  const playingMusic = usePlayerMusicInfo()
  const addModalRef = useRef<MusicAddModalType>(null)
  const [loading, setLoading] = useState(false)
  const [tracks, setTracks] = useState<LX.Music.MusicInfoOnline[]>([])
  const [boardId, setBoardId] = useState<'tx__4' | 'tx__26' | 'tx__27'>('tx__4')

  const loadQQDaily = useCallback(async (id: 'tx__4' | 'tx__26' | 'tx__27') => {
    setLoading(true)
    try {
      const bangid = id.replace('tx__', '')
      const res = await txSdk.leaderboard.getList(bangid, 1)
      const list = (res?.list || []).slice(0, 30).map((item: any) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
      setTracks(list)
    } catch {
      toast('QQ 音乐每日精选加载失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadQQDaily(boardId)
  }, [boardId, loadQQDaily])

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={tracks}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16, paddingTop: 10, gap: 10 }}>
            <View style={[styles.qqBanner, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
              <View style={{ flex: 1, gap: 3 }}>
                <Text size={14} color={c.text} style={{ fontWeight: '700' }}>
                  {isQQLoggedIn ? 'QQ 音乐账号已连接' : '连接 QQ 音乐账号'}
                </Text>
                <Text size={11} color={c.muted}>
                  {isQQLoggedIn ? '已启用 QQ 音乐 Cookie，可同步体验高品曲库' : '一键网页登录后可携带 QQ 音乐 Cookie 畅听'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => global.app_event.showQQLogin()}
                style={[styles.loginPill, { backgroundColor: isQQLoggedIn ? c.card : c.accent }]}
              >
                <Text size={11} color={isQQLoggedIn ? c.text : c.onAccent} style={{ fontWeight: '700' }}>
                  {isQQLoggedIn ? '切换账号' : '网页登录'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {([
                  ['tx__4', '流行指数'],
                  ['tx__27', '每日新歌'],
                  ['tx__26', '精选热歌'],
                ] as const).map(([id, label]) => {
                  const active = boardId === id
                  return (
                    <TouchableOpacity
                      key={id}
                      onPress={() => setBoardId(id)}
                      style={[
                        styles.subChip,
                        {
                          backgroundColor: active ? c.accentSoft : c.glass,
                          borderColor: active ? c.accent : c.glassLine,
                        },
                      ]}
                    >
                      <Text size={11} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
              {tracks.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    void playOnlineList('dailyrec_tx', tracks, 0)
                  }}
                  style={[styles.playAllBtn, { backgroundColor: c.accent }]}
                >
                  <Icon name="play" size={11} color={c.onAccent} />
                  <Text size={11} color={c.onAccent} style={{ fontWeight: '700' }}>
                    播放全部
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={{ paddingVertical: 56, alignItems: 'center' }}>
            {loading ? <ActivityIndicator color={c.accent} /> : <Text size={13} color={c.muted}>暂无数据</Text>}
          </View>
        }
        renderItem={({ item, index }) => {
          const isPlaying = playingMusic.id === item.id
          return (
            <View
              style={[
                styles.qqRow,
                {
                  borderBottomColor: c.line,
                  backgroundColor: isPlaying ? c.accentSoft : 'transparent',
                },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  void playOnlineList('dailyrec_tx', tracks, index)
                }}
                style={styles.qqRowMain}
              >
                <View style={styles.qqCoverWrap}>
                  <Image url={item.meta.picUrl} style={styles.qqCover} />
                  {isPlaying ? (
                    <View style={styles.qqCoverMask}>
                      <PlayingIcon color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Text size={14} numberOfLines={1} color={isPlaying ? c.accent : c.text} style={{ fontWeight: '600' }}>
                    {item.name}
                  </Text>
                  <Text size={11} numberOfLines={1} color={c.muted}>
                    {item.singer}
                    {item.meta.albumName ? ` · ${item.meta.albumName}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  addTempPlayList([{ listId: 'dailyrec_tx', musicInfo: item, isTop: true }])
                  toast(`《${item.name}》已加入下一首播放`)
                }}
                style={styles.qqIconBtn}
              >
                <SvgIcon name="queue" size={15} color={c.muted} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => addModalRef.current?.show({ musicInfo: item, listId: 'dailyrec_tx', isMove: false })}
                style={styles.qqIconBtn}
              >
                <Icon name="add-music" size={16} color={c.muted} />
              </TouchableOpacity>
            </View>
          )
        }}
      />
      <MusicAddModal ref={addModalRef} />
    </View>
  )
})

const Tabs = ({
  platform,
  onPlatformChange,
  activeTab,
  onTabChange,
  isStylized,
  setIsStylized,
  onOpenModal,
  wyLoggedIn,
}: {
  platform: PlatformTab
  onPlatformChange: (p: PlatformTab) => void
  activeTab: 'songs' | 'playlists'
  onTabChange: (tab: 'songs' | 'playlists') => void
  isStylized: boolean
  setIsStylized: (v: boolean) => void
  onOpenModal: () => void
  wyLoggedIn: boolean
}) => {
  const c = useFlowColors()
  return (
    <View style={[styles.tabsWrap, { borderBottomColor: c.line }]}>
      <View style={[styles.platformSeg, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        {([
          ['wy', '网易云日推'],
          ['tx', 'QQ 每日精选'],
        ] as const).map(([id, label]) => {
          const active = platform === id
          return (
            <TouchableOpacity
              key={id}
              onPress={() => onPlatformChange(id)}
              style={[styles.platformBtn, active && { backgroundColor: c.accent }]}
            >
              <Text size={12} color={active ? c.onAccent : c.muted} style={{ fontWeight: active ? '700' : '600' }}>
                {label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>

      {platform === 'wy' && wyLoggedIn ? (
        <View style={styles.wySubRow}>
          {activeTab === 'songs' ? (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <TouchableOpacity
                onPress={() => setIsStylized(false)}
                style={[
                  styles.subChip,
                  {
                    backgroundColor: !isStylized ? c.accentSoft : c.glass,
                    borderColor: !isStylized ? c.accent : c.glassLine,
                  },
                ]}
              >
                <Text size={11} color={!isStylized ? c.accent : c.muted} style={{ fontWeight: !isStylized ? '700' : '500' }}>
                  默认日推
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  if (!isStylized) setIsStylized(true)
                  else onOpenModal()
                }}
                style={[
                  styles.subChip,
                  {
                    backgroundColor: isStylized ? c.accentSoft : c.glass,
                    borderColor: isStylized ? c.accent : c.glassLine,
                  },
                ]}
              >
                <Text size={11} color={isStylized ? c.accent : c.muted} style={{ fontWeight: isStylized ? '700' : '500' }}>
                  {isStylized ? '风格化 ▾' : '风格化'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View />
          )}

          <View style={{ flexDirection: 'row', gap: 6 }}>
            {([
              ['songs', '推荐歌曲'],
              ['playlists', '推荐歌单'],
            ] as const).map(([id, label]) => {
              const active = activeTab === id
              return (
                <TouchableOpacity
                  key={id}
                  onPress={() => onTabChange(id)}
                  style={[
                    styles.subChip,
                    {
                      backgroundColor: active ? c.accentSoft : 'transparent',
                      borderColor: active ? c.accent : 'transparent',
                    },
                  ]}
                >
                  <Text size={12} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
                    {label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </View>
      ) : null}
    </View>
  )
}

export default memo(() => {
  const c = useFlowColors()
  const theme = useTheme()
  const wyCookie = useSettingValue('common.wy_cookie')
  const wyLoggedIn = Boolean(wyCookie && wyCookie.trim().length > 10)
  const [platform, setPlatform] = useState<PlatformTab>('wy')
  const [activeTab, setActiveTab] = useState<'songs' | 'playlists'>('songs')
  const [isStylized, setIsStylized] = useState(false)
  const [showStylizedModal, setShowStylizedModal] = useState(false)
  const [stylizedSelection, setStylizedSelection] = useState<StylizedSelection>(null)

  useEffect(() => {
    void loadStylizedSelection().then((data) => {
      if (data) setStylizedSelection(data)
    })
  }, [])

  const pagerViewRef = useRef<PagerView>(null)
  const [selectedPlaylist, setSelectedPlaylist] = useState<ListInfoItem | null>(null)
  const selectedPlaylistRef = useRef(selectedPlaylist)
  selectedPlaylistRef.current = selectedPlaylist
  const isHomePageScrollEnabled = useSettingValue('common.homePageScroll')
  const navStatus = useSettingValue('common.navStatus')
  const visibleNavs = useMemo(() => {
    return NAV_MENUS.filter(
      (menu) =>
        menu.id !== 'nav_play_history' &&
        (menu.id === 'nav_search' || menu.id === 'nav_setting' || (navStatus[menu.id] ?? true))
    )
  }, [navStatus])
  const activeNavId = useNavActiveId()

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gestureState) => {
        if (!isHomePageScrollEnabled) return false
        return Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.5 && Math.abs(gestureState.dx) > 10
      },
      onPanResponderRelease: (_evt, gestureState) => {
        const { dx } = gestureState
        const currentIndex = visibleNavs.findIndex((nav) => nav.id === activeNavId)
        if (activeTab === 'songs' && dx > 50 && currentIndex > 0) {
          setNavActiveId(visibleNavs[currentIndex - 1].id)
        }
        if (activeTab === 'playlists' && dx < -50 && currentIndex < visibleNavs.length - 1) {
          setNavActiveId(visibleNavs[currentIndex + 1].id)
        }
      },
    })
  ).current

  const handleTabChange = (newTab: 'songs' | 'playlists') => {
    if (activeTab === newTab) return
    setActiveTab(newTab)
    pagerViewRef.current?.setPage(newTab === 'songs' ? 0 : 1)
  }

  const onPageSelected = useCallback(
    (event: PagerViewOnPageSelectedEvent) => {
      const newTab = event.nativeEvent.position === 0 ? 'songs' : 'playlists'
      if (newTab !== activeTab) {
        setActiveTab(newTab)
      }
    },
    [activeTab]
  )

  const handleOpenDetail = useCallback((playlistInfo: ListInfoItem) => {
    setSelectedPlaylist(playlistInfo)
  }, [])

  const handleCloseDetail = useCallback(() => {
    setSelectedPlaylist(null)
  }, [])

  useEffect(() => {
    const onBackPress = () => {
      if (selectedPlaylistRef.current) {
        if (commonState.componentIds.length > 1) return false
        setSelectedPlaylist(null)
        return true
      }
      return false
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress)
    return () => subscription.remove()
  }, [])

  return (
    <View style={{ flex: 1 }}>
      <View
        style={[{ flex: 1 }, selectedPlaylist ? { opacity: 0 } : null]}
        pointerEvents={selectedPlaylist ? 'none' : 'auto'}
        {...(isHomePageScrollEnabled ? panResponder.panHandlers : {})}
      >
        <Tabs
          platform={platform}
          onPlatformChange={setPlatform}
          activeTab={activeTab}
          onTabChange={handleTabChange}
          isStylized={isStylized}
          setIsStylized={setIsStylized}
          onOpenModal={() => setShowStylizedModal(true)}
          wyLoggedIn={wyLoggedIn}
        />

        {platform === 'tx' ? (
          <QQDailyPanel />
        ) : !wyLoggedIn ? (
          <View style={styles.unauthWrap}>
            <View style={[styles.unauthCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
              <View style={[styles.unauthIcon, { backgroundColor: c.accentSoft }]}>
                <SvgIcon name="sparkles" size={28} color={c.accent} />
              </View>
              <Text size={17} color={c.text} style={{ fontWeight: '700' }}>
                登录网易云获取每日推荐
              </Text>
              <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 19 }}>
                网页一键登录后即可同步网易云每日 30 首与私人推荐歌单；也可以免登录直接使用本地智能「为你推荐」。
              </Text>
              <TouchableOpacity
                onPress={() => global.app_event.showWebLogin()}
                style={[styles.primaryBtn, { backgroundColor: c.accent }]}
              >
                <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                  一键网页登录网易云音乐
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setNavActiveId('nav_recommendations')}
                style={[styles.secondaryBtn, { backgroundColor: c.card, borderColor: c.line }]}
              >
                <SvgIcon name="sparkles" size={14} color={c.accent} />
                <Text size={13} color={c.text} style={{ fontWeight: '600' }}>
                  免登录打开「LX 为你推荐」
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <>
            <PagerView
              ref={pagerViewRef}
              style={{ flex: 1 }}
              initialPage={activeTab === 'songs' ? 0 : 1}
              onPageSelected={onPageSelected}
              scrollEnabled={!isHomePageScrollEnabled}
            >
              <View key="1">
                {activeTab === 'songs' && <RecSongs isStylized={isStylized} stylizedSelection={stylizedSelection} />}
              </View>
              <View key="2">
                <RecPlaylists onOpenDetail={handleOpenDetail} />
              </View>
            </PagerView>
            <StylizedModal
              visible={showStylizedModal}
              onClose={() => setShowStylizedModal(false)}
              onConfirm={(selection) => {
                setStylizedSelection(selection)
                setShowStylizedModal(false)
                setIsStylized(true)
              }}
            />
          </>
        )}
      </View>
      {selectedPlaylist && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme['c-content-background'] }]}>
          <SonglistDetail info={selectedPlaylist} onBack={handleCloseDetail} initialScrollToInfo={null} />
        </View>
      )}
    </View>
  )
})

const styles = createStyle({
  tabsWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  platformSeg: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
    gap: 4,
  },
  platformBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wySubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  subChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  unauthWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  unauthCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  unauthIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    width: '100%',
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  secondaryBtn: {
    width: '100%',
    height: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  qqBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  loginPill: {
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    justifyContent: 'center',
  },
  playAllBtn: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
  },
  qqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  qqRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  qqCoverWrap: {
    width: 46,
    height: 46,
    borderRadius: 9,
    overflow: 'hidden',
    position: 'relative',
  },
  qqCover: {
    width: 46,
    height: 46,
    borderRadius: 9,
  },
  qqCoverMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qqIconBtn: {
    width: 40,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
