import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native'
import { setNavActiveId } from '@/core/common'
import { openSettingSection } from '@/core/flowNavigation'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { type ListInfoItem } from '@/store/songlist/state'
import commonState from '@/store/common/state'
import SonglistDetail from '../../../SonglistDetail'
import AccountPlaylistSection from './AccountPlaylistSection'
import { ActionGrid, ActionRows, SectionTitle, styles } from './components'

export default () => {
  const theme = useTheme()
  const wyCookie = useSettingValue('common.wy_cookie')
  const txCookie = useSettingValue('common.tx_cookie')
  const wyOn = Boolean(wyCookie && wyCookie.trim().length > 10)
  const txOn = Boolean(txCookie && txCookie.trim().length > 10)
  const accountBadge = wyOn && txOn ? '网易云·QQ' : wyOn ? '网易云已连' : txOn ? 'QQ已连' : '去登录'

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
        <ActionGrid
          items={[
            {
              title: '为你推荐',
              detail: 'LX 智能画像与 AI 策展',
              icon: 'svg:sparkles',
              badge: 'LX / AI',
              onPress: () => setNavActiveId('nav_recommendations'),
            },
            {
              title: 'B 站音乐',
              detail: '搜索与收藏夹 / BV 直连',
              icon: 'svg:bilibili',
              badge: '免登直连',
              onPress: () => setNavActiveId('nav_bilibili'),
            },
          ]}
        />

        <SectionTitle title="在线账号歌单" />
        <AccountPlaylistSection onOpenPlaylist={handleOpenPlaylist} />

        <SectionTitle title="平台曲库" />
        <ActionRows
          items={[
            {
              title: '听歌识曲',
              detail: '网易云 + Shazam 双引擎实时识曲',
              icon: 'svg:mic-wave',
              badge: '双引擎',
              onPress: () => setNavActiveId('nav_song_recognizer'),
            },
            { title: '歌单广场', detail: '按风格、场景与心情选歌', icon: 'album', onPress: () => setNavActiveId('nav_songlist') },
            { title: '排行榜', detail: '热歌、新歌与飙升趋势', icon: 'leaderboard', onPress: () => setNavActiveId('nav_top') },
            { title: '每日推荐', detail: '网易云日推与 QQ 每日精选', icon: 'svg:calendar', onPress: () => setNavActiveId('nav_daily_rec') },
          ]}
        />

        <SectionTitle title="云端与账号" />
        <ActionRows
          items={[
            { title: 'WebDAV 音乐', detail: '连接你的私有网盘曲库', icon: 'svg:webdav', onPress: () => setNavActiveId('nav_webdav') },
            { title: 'OneDrive 音乐', detail: '直接串流网盘中的音频', icon: 'svg:onedrive', onPress: () => setNavActiveId('nav_onedrive') },
            {
              title: '音源与账号',
              detail: '自定义源、网易云 / QQ 账号登录',
              icon: 'slider',
              badge: accountBadge,
              onPress: () => openSettingSection('services'),
            },
          ]}
        />
      </ScrollView>

      {selectedPlaylist ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: theme['c-content-background'] }]}>
          <SonglistDetail info={selectedPlaylist} onBack={handleCloseDetail} initialScrollToInfo={null} />
        </View>
      ) : null}
    </View>
  )
}
