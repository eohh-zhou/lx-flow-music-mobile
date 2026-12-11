import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BackHandler, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import FlowIcon from '@/components/common/FlowIcon'
import FlowArtwork from '@/components/common/FlowArtwork'
import { setNavActiveId } from '@/core/common'
import { openSettingSection } from '@/core/flowNavigation'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useFlowColors } from '@/theme/flow'
import { type ListInfoItem } from '@/store/songlist/state'
import commonState from '@/store/common/state'
import SonglistDetail from '../../../SonglistDetail'
import AccountPlaylistSection from './AccountPlaylistSection'
import { SectionTitle, styles } from './components'

export default () => {
  const theme = useTheme()
  const c = useFlowColors()
  const wyCookie = useSettingValue('common.wy_cookie')
  const txCookie = useSettingValue('common.tx_cookie')
  const wyOn = Boolean(wyCookie && wyCookie.trim().length > 10)
  const txOn = Boolean(txCookie && txCookie.trim().length > 10)
  const accountLabel =
    wyOn && txOn ? '已连 QQ · 网易云' : wyOn ? '已连网易云' : txOn ? '已连 QQ' : '音源与账号'

  const todayLabel = useMemo(() => {
    const now = new Date()
    return `${now.getMonth() + 1}月${now.getDate()}日 · 每日精选`
  }, [])

  const [selectedPlaylist, setSelectedPlaylist] = useState<ListInfoItem | null>(null)
  const selectedRef = useRef<ListInfoItem | null>(null)
  selectedRef.current = selectedPlaylist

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
      if (commonState.navActiveId !== 'nav_online') return false
      setSelectedPlaylist(null)
      return true
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', onBackPress)
    return () => sub.remove()
  }, [])

  return (
    <View style={{ flex: 1 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
        {/* 视觉双卡：与发现页一致的黑胶渐变质感 */}
        <View style={onlineStyles.heroRow}>
          {([
            {
              id: 'nav_daily_rec' as const,
              variant: 'sunset' as const,
              eyebrow: todayLabel,
              title: '每日推荐',
              subtitle: '网易云日推与 QQ 每日精选',
            },
            {
              id: 'nav_bilibili' as const,
              variant: 'blue' as const,
              eyebrow: '免登直连 · 收藏夹',
              title: 'B 站音乐',
              subtitle: '搜索、BV 直连与导入歌单',
            },
          ]).map((card) => (
            <TouchableOpacity
              key={card.id}
              accessibilityRole="button"
              accessibilityLabel={card.title}
              activeOpacity={0.85}
              onPress={() => setNavActiveId(card.id)}
              style={onlineStyles.heroCard}
            >
              <View style={onlineStyles.artwork}>
                <FlowArtwork variant={card.variant} />
                <View style={onlineStyles.artText}>
                  <Text size={10} color="#FFFFFF" style={{ letterSpacing: 0.5, opacity: 0.9 }}>
                    {card.eyebrow}
                  </Text>
                  <Text size={18} color="#FFFFFF" style={onlineStyles.artTitle}>
                    {card.title}
                  </Text>
                </View>
                <View style={onlineStyles.arrowCircle}>
                  <Icon name="chevron-right" rawSize={17} color="#FFFFFF" />
                </View>
              </View>
              <Text size={11} color={c.muted} numberOfLines={1} style={{ marginTop: 7, marginLeft: 2 }}>
                {card.subtitle}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* 核心区：QQ 音乐 & 网易云音乐折叠展开歌单 */}
        <SectionTitle
          title="在线账号歌单"
          action={accountLabel}
          onPress={() => openSettingSection('services')}
        />
        <AccountPlaylistSection onOpenPlaylist={handleOpenPlaylist} />

        {/* 私有云曲库：精致横向双列玻璃卡 */}
        <SectionTitle title="私有云曲库" />
        <View style={onlineStyles.cloudGrid}>
          {([
            {
              id: 'nav_webdav' as const,
              title: 'WebDAV 音乐',
              detail: '连接你的私有网盘曲库',
              icon: 'svg:webdav',
              tint: 'rgba(59, 130, 246, 0.13)',
              color: '#3B82F6',
            },
            {
              id: 'nav_onedrive' as const,
              title: 'OneDrive 音乐',
              detail: '直接串流网盘中的音频',
              icon: 'svg:onedrive',
              tint: 'rgba(14, 165, 233, 0.13)',
              color: '#0EA5E9',
            },
          ]).map((item) => (
            <TouchableOpacity
              key={item.id}
              activeOpacity={0.82}
              accessibilityRole="button"
              onPress={() => setNavActiveId(item.id)}
              style={[
                onlineStyles.cloudCard,
                { backgroundColor: c.glass, borderColor: c.glassLine },
              ]}
            >
              <View style={onlineStyles.cloudTop}>
                <View style={[onlineStyles.cloudIcon, { backgroundColor: item.tint }]}>
                  <FlowIcon name={item.icon} size={20} color={item.color} />
                </View>
                <Icon name="chevron-right" rawSize={15} color={c.muted} />
              </View>
              <Text size={14} color={c.text} style={{ fontWeight: '700' }} numberOfLines={1}>
                {item.title}
              </Text>
              <Text size={11} color={c.muted} numberOfLines={1}>
                {item.detail}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {selectedPlaylist ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme['c-content-background'] }]}>
          <SonglistDetail info={selectedPlaylist} onBack={handleCloseDetail} initialScrollToInfo={null} />
        </View>
      ) : null}
    </View>
  )
}

const onlineStyles = StyleSheet.create({
  heroRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 6,
  },
  heroCard: {
    flex: 1,
  },
  artwork: {
    height: 124,
    borderRadius: 18,
    overflow: 'hidden',
  },
  artText: {
    position: 'absolute',
    top: 15,
    left: 14,
    right: 10,
  },
  artTitle: {
    fontWeight: '700',
    marginTop: 8,
  },
  arrowCircle: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF30',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cloudGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  cloudCard: {
    flex: 1,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 6,
    minHeight: 106,
  },
  cloudTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  cloudIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
