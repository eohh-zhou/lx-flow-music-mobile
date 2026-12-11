import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { useSettingValue } from '@/store/setting/hook'
import { useWyUid } from '@/store/user/hook'
import { setWySubscribedPlaylists, setWyUid } from '@/store/user/action'
import { type ListInfoItem } from '@/store/songlist/state'
import { formatPlayCount } from '@/utils'
import { toast } from '@/utils/tools'
import {
  clearAccountPlaylistsCache,
  fetchQQAccountPlaylists,
  fetchWyAccountPlaylists,
  getCachedAccountPlaylists,
  hydrateQQPlaylistFirstCovers,
  hydrateWyPlaylistFirstCovers,
  splitAccountPlaylists,
  type AccountPlaylistItem,
  type AccountPlaylistSource,
} from '@/utils/accountPlaylists'

type GroupTab = 'created' | 'collected'

interface PlatformConfig {
  source: AccountPlaylistSource
  title: string
  shortName: string
  brandColor: string
  brandBg: string
  iconName: string
  loginHint: string
  loginBtnLabel: string
  onLogin: () => void
}

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const toSonglistInfo = (item: AccountPlaylistItem): ListInfoItem => ({
  id: item.id,
  name: item.name,
  author: item.author,
  img: item.img,
  play_count: item.playCount ? formatPlayCount(item.playCount) : '',
  desc: item.desc,
  source: item.source,
  userId: item.userId,
  total: item.trackCount,
})

const PlatformAccordion = memo(
  ({
    config,
    cookie,
    defaultExpanded = false,
    onOpenPlaylist,
  }: {
    config: PlatformConfig
    cookie: string
    defaultExpanded?: boolean
    onOpenPlaylist: (info: ListInfoItem) => void
  }) => {
    const c = useFlowColors()
    const wyUid = useWyUid()
    const wyUidRef = useRef(wyUid)
    wyUidRef.current = wyUid
    const trimmedCookie = cookie ? cookie.trim() : ''
    const isLoggedIn = trimmedCookie.length > 10

    const [expanded, setExpanded] = useState(defaultExpanded)
    const [groupTab, setGroupTab] = useState<GroupTab>('created')
    const [loading, setLoading] = useState(false)
    const [errorMsg, setErrorMsg] = useState('')
    const [items, setItems] = useState<AccountPlaylistItem[]>(() =>
      isLoggedIn ? getCachedAccountPlaylists(config.source, trimmedCookie) ?? [] : []
    )
    const reqIdRef = useRef(0)
    const mountedRef = useRef(true)

    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        reqIdRef.current += 1
      }
    }, [])

    const loadPlaylists = useCallback(
      async (forceRefresh = false) => {
        if (!isLoggedIn) {
          setItems([])
          setErrorMsg('')
          setLoading(false)
          return
        }
        const seq = ++reqIdRef.current
        setLoading(true)
        setErrorMsg('')
        if (forceRefresh) clearAccountPlaylistsCache(config.source)

        try {
          if (config.source === 'tx') {
            const list = await fetchQQAccountPlaylists(trimmedCookie, forceRefresh)
            if (!mountedRef.current || reqIdRef.current !== seq) return
            setItems(list)
            setLoading(false)
            // Resolve each QQ playlist's first-track album art in the background
            void hydrateQQPlaylistFirstCovers(list, trimmedCookie, (playlistId, coverUrl) => {
              if (!mountedRef.current || reqIdRef.current !== seq) return
              setItems((prev) =>
                prev.map((item) => (item.id === playlistId ? { ...item, img: coverUrl } : item))
              )
            })
          } else {
            const { uid, list } = await fetchWyAccountPlaylists(trimmedCookie, wyUidRef.current, forceRefresh)
            if (!mountedRef.current || reqIdRef.current !== seq) return
            if (uid && String(wyUidRef.current || '') !== uid) setWyUid(uid)
            setItems(list)
            // Keep legacy store in sync so SonglistDetail knows user's subscribed playlists
            setWySubscribedPlaylists(
              list.map((p) => ({
                id: p.rawId,
                userId: Number(p.userId || 0),
                name: p.name,
                coverImgUrl: p.img,
                trackCount: p.trackCount,
                playCount: p.playCount,
                description: p.desc,
                creator: { nickname: p.author },
              }))
            )
            setLoading(false)
            // Resolve each NetEase playlist's first-track album art in the background
            void hydrateWyPlaylistFirstCovers(list, trimmedCookie, (playlistId, coverUrl) => {
              if (!mountedRef.current || reqIdRef.current !== seq) return
              setItems((prev) =>
                prev.map((item) => (item.id === playlistId ? { ...item, img: coverUrl } : item))
              )
            })
          }
        } catch (err: any) {
          if (!mountedRef.current || reqIdRef.current !== seq) return
          const msg = err?.message || `获取${config.shortName}歌单失败`
          setErrorMsg(msg)
          setLoading(false)
          if (forceRefresh) toast(msg)
        }
      },
      [config.shortName, config.source, isLoggedIn, trimmedCookie]
    )

    // Load automatically when expanded or after user logs in while expanded
    useEffect(() => {
      if (!isLoggedIn) {
        setItems([])
        setErrorMsg('')
        return
      }
      if (expanded) {
        void loadPlaylists(false)
      }
    }, [expanded, isLoggedIn, trimmedCookie, loadPlaylists])

    const { created, collected } = useMemo(() => splitAccountPlaylists(items), [items])

    useEffect(() => {
      if (groupTab === 'created' && created.length === 0 && collected.length > 0) {
        setGroupTab('collected')
      } else if (groupTab === 'collected' && collected.length === 0 && created.length > 0) {
        setGroupTab('created')
      }
    }, [groupTab, created.length, collected.length])

    const visibleList = groupTab === 'created' ? created : collected

    const subtitle = useMemo(() => {
      if (!isLoggedIn) return '未登录 · 点击展开去登录'
      if (loading && items.length === 0) return '正在获取账号歌单...'
      if (items.length > 0) return `自建 ${created.length} · 收藏 ${collected.length} · 点击${expanded ? '收起' : '展开'}`
      return `已连接 · 点击展开查看歌单`
    }, [isLoggedIn, loading, items.length, created.length, collected.length, expanded])

    return (
      <View style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <TouchableOpacity
          activeOpacity={0.78}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.cardHeader}
        >
          <View style={[styles.platformIcon, { backgroundColor: config.brandBg }]}>
            <Icon name={config.iconName} rawSize={21} color={config.brandColor} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text size={15} color={c.text} style={{ fontWeight: '700' }} numberOfLines={1}>
              {config.title}
            </Text>
            <Text size={11} color={c.muted} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          <View
            style={[
              styles.badge,
              { backgroundColor: isLoggedIn ? config.brandBg : c.card },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isLoggedIn ? config.brandColor : c.muted },
              ]}
            />
            <Text size={10} color={isLoggedIn ? config.brandColor : c.muted} style={{ fontWeight: '700' }}>
              {isLoggedIn ? '已连接' : '未登录'}
            </Text>
          </View>
          <View
            style={[
              styles.chevronWrap,
              { transform: [{ rotate: expanded ? '90deg' : '0deg' }] },
            ]}
          >
            <Icon name="chevron-right" rawSize={16} color={c.muted} />
          </View>
        </TouchableOpacity>

        {expanded ? (
          <View style={[styles.expandedBody, { borderTopColor: c.line }]}>
            {!isLoggedIn ? (
              <View style={styles.emptyBlock}>
                <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                  {config.loginHint}
                </Text>
                <TouchableOpacity
                  onPress={config.onLogin}
                  hitSlop={HIT_SLOP}
                  style={[styles.primaryBtn, { backgroundColor: c.accent }]}
                >
                  <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                    {config.loginBtnLabel}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={styles.groupBar}>
                  <View style={styles.groupTabs}>
                    {([
                      ['created', `自建歌单 (${created.length})`],
                      ['collected', `收藏歌单 (${collected.length})`],
                    ] as const).map(([tabId, label]) => {
                      const active = groupTab === tabId
                      return (
                        <TouchableOpacity
                          key={tabId}
                          onPress={() => setGroupTab(tabId)}
                          hitSlop={HIT_SLOP}
                          style={[
                            styles.groupTabBtn,
                            {
                              backgroundColor: active ? c.accentSoft : c.card,
                              borderColor: active ? c.accent : c.line,
                            },
                          ]}
                        >
                          <Text
                            size={12}
                            color={active ? c.accent : c.muted}
                            style={{ fontWeight: active ? '700' : '500' }}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                  <TouchableOpacity
                    disabled={loading}
                    onPress={() => {
                      void loadPlaylists(true)
                    }}
                    hitSlop={HIT_SLOP}
                    style={[styles.refreshBtn, { backgroundColor: c.card }]}
                  >
                    {loading ? (
                      <ActivityIndicator size="small" color={c.accent} />
                    ) : (
                      <Text size={12} color={c.accent} style={{ fontWeight: '600' }}>
                        刷新
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>

                {errorMsg && items.length === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                      {errorMsg}
                    </Text>
                    <View style={styles.errorBtnRow}>
                      <TouchableOpacity
                        onPress={() => {
                          void loadPlaylists(true)
                        }}
                        style={[styles.secondaryBtn, { backgroundColor: c.accentSoft }]}
                      >
                        <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
                          重试加载
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={config.onLogin}
                        style={[styles.secondaryBtn, { backgroundColor: c.card }]}
                      >
                        <Text size={12} color={c.text}>
                          重新登录
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : loading && items.length === 0 ? (
                  <View style={styles.loadingBlock}>
                    <ActivityIndicator size="small" color={c.accent} />
                    <Text size={12} color={c.muted} style={{ marginLeft: 8 }}>
                      正在读取{config.shortName}歌单与封面...
                    </Text>
                  </View>
                ) : visibleList.length === 0 ? (
                  <View style={styles.emptyBlock}>
                    <Text size={12} color={c.muted}>
                      当前分组下还没有歌单
                    </Text>
                  </View>
                ) : (
                  <View style={styles.playlistList}>
                    {visibleList.map((item, idx) => (
                      <TouchableOpacity
                        key={item.id}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        onPress={() => onOpenPlaylist(toSonglistInfo(item))}
                        style={[
                          styles.playlistRow,
                          idx > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
                        ]}
                      >
                        <Image url={item.img} style={styles.cover} />
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <Text size={11} color={c.muted} numberOfLines={1}>
                            {item.trackCount > 0 ? `${item.trackCount} 首` : '在线歌单'}
                            {item.author ? ` · ${item.author}` : ''}
                          </Text>
                        </View>
                        <Icon name="chevron-right" rawSize={15} color={c.muted} />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        ) : null}
      </View>
    )
  }
)

export default memo(
  ({
    onOpenPlaylist,
    defaultExpandedSources = [],
  }: {
    onOpenPlaylist: (info: ListInfoItem) => void
    defaultExpandedSources?: AccountPlaylistSource[]
  }) => {
    const txCookie = useSettingValue('common.tx_cookie')
    const wyCookie = useSettingValue('common.wy_cookie')

    const qqConfig = useMemo<PlatformConfig>(
      () => ({
        source: 'tx',
        title: 'QQ 音乐在线歌单',
        shortName: 'QQ 音乐',
        brandColor: '#1EA965',
        brandBg: 'rgba(30, 169, 101, 0.14)',
        iconName: 'album',
        loginHint: '登录 QQ 音乐后可同步获取「我喜欢」、自建歌单与收藏歌单',
        loginBtnLabel: 'QQ 账密登录',
        onLogin: () => global.app_event.showQQLogin(),
      }),
      []
    )

    const wyConfig = useMemo<PlatformConfig>(
      () => ({
        source: 'wy',
        title: '网易云音乐在线歌单',
        shortName: '网易云',
        brandColor: '#E13D3D',
        brandBg: 'rgba(225, 61, 61, 0.13)',
        iconName: 'love-filled',
        loginHint: '登录网易云音乐后可同步获取「我喜欢的音乐」、自建歌单与收藏歌单',
        loginBtnLabel: '网易云网页登录',
        onLogin: () => global.app_event.showWebLogin(),
      }),
      []
    )

    return (
      <View style={styles.sectionWrap}>
        <PlatformAccordion
          config={qqConfig}
          cookie={txCookie}
          defaultExpanded={defaultExpandedSources.includes('tx')}
          onOpenPlaylist={onOpenPlaylist}
        />
        <PlatformAccordion
          config={wyConfig}
          cookie={wyCookie}
          defaultExpanded={defaultExpandedSources.includes('wy')}
          onOpenPlaylist={onOpenPlaylist}
        />
      </View>
    )
  }
)

const styles = StyleSheet.create({
  sectionWrap: {
    gap: 10,
  },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  cardHeader: {
    minHeight: 66,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  platformIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  chevronWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandedBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
  },
  groupBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  groupTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  groupTabBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtn: {
    minHeight: 36,
    minWidth: 52,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistList: {
    gap: 0,
  },
  playlistRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 9,
    paddingHorizontal: 4,
  },
  cover: {
    width: 50,
    height: 50,
    borderRadius: 12,
  },
  loadingBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
  },
  emptyBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 12,
    gap: 12,
  },
  primaryBtn: {
    minHeight: 42,
    paddingHorizontal: 20,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  secondaryBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
