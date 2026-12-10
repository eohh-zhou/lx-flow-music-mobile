import { memo, useRef, useCallback, useMemo, useState, useEffect } from 'react'
import { View, StyleSheet, TouchableOpacity } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { pop, navigations } from '@/navigation'
import { useTheme } from '@/store/theme/hook'
import { useFlowColors } from '@/theme/flow'
import { usePlayMusicInfo } from '@/store/player/hook'
import Text from '@/components/common/Text'
import { scaleSizeH } from '@/utils/pixelRatio'
import { HEADER_HEIGHT as _HEADER_HEIGHT, LIST_IDS, NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import commonState from '@/store/common/state'
import { setNavActiveId } from '@/core/common'
import SettingPopup, { type SettingPopupType } from '../../components/SettingPopup'
import LandscapeImmersionSettingPopup, { type LandscapeImmersionSettingPopupType } from '../../components/LandscapeImmersionSettingPopup'
import DesktopLyricBtn from '../Player/components/MoreBtn/DesktopLyricBtn'
import { useStatusbarHeight } from '@/store/common/hook'
import { addListMusics, removeListMusics } from '@/core/list'
import { getListMusicSync } from '@/utils/listManage'
import settingState from '@/store/setting/state'
import { toast } from '@/utils/tools'
import Btn from './Btn'
import TimeoutExitBtn from './TimeoutExitBtn'
import Marquee from './Marquee'
import StatusBar from '@/components/common/StatusBar'

export const HEADER_HEIGHT = scaleSizeH(_HEADER_HEIGHT)

const SOURCE_BADGES: Record<string, string> = {
  wy: '网易云',
  tx: 'QQ',
  kw: '酷我',
  kg: '酷狗',
  mg: '咪咕',
  bili: 'B站',
  git: 'Git',
  local: '本地',
}

const resolveQualityLabel = (musicInfo: LX.Music.MusicInfo): string => {
  if (musicInfo.source === 'local') return (musicInfo.meta.ext || 'LOCAL').toUpperCase()
  const q = (musicInfo as LX.Music.MusicInfoOnline).meta?._qualitys ?? {}
  if (q.master) return '母带'
  if (q.hires) return 'HR'
  if (q.flac) return 'SQ'
  if (q['320k']) return 'HQ'
  return ''
}

const jumpSearch = (keyword: string) => {
  const query = keyword.trim()
  if (!query) return
  const topId = commonState.componentIds[commonState.componentIds.length - 1]?.id
  if (topId) void pop(topId)
  setNavActiveId('nav_search')
  setTimeout(() => {
    global.app_event.triggerSearch(query)
  }, 160)
}

export const TrackTitle = () => {
  const theme = useTheme()
  const c = useFlowColors()
  const playMusicInfo = usePlayMusicInfo()
  const musicInfo = playMusicInfo.musicInfo
    ? ('progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo : playMusicInfo.musicInfo)
    : null

  const [inLove, setInLove] = useState(false)

  useEffect(() => {
    const syncLove = () => {
      if (!musicInfo) {
        setInLove(false)
        return
      }
      const list = getListMusicSync(LIST_IDS.LOVE)
      setInLove(list.some((item) => item.id === musicInfo.id))
    }
    syncLove()
    global.app_event.on('myListMusicUpdate', syncLove)
    return () => {
      global.app_event.off('myListMusicUpdate', syncLove)
    }
  }, [musicInfo?.id])

  const handleToggleLove = useCallback(() => {
    if (!musicInfo) return
    if (inLove) {
      void removeListMusics(LIST_IDS.LOVE, [musicInfo.id]).then(() => {
        setInLove(false)
        toast('已从「我喜欢」移除')
      })
    } else {
      void addListMusics(LIST_IDS.LOVE, [musicInfo], settingState.setting['list.addMusicLocationType']).then(() => {
        setInLove(true)
        toast('已收藏到「我喜欢」')
      })
    }
  }, [musicInfo, inLove])

  const handleArtistPress = useCallback(
    (artist: { id?: string | number; name: string }) => {
      if (!musicInfo) return
      if (musicInfo.source === 'wy' && artist.id) {
        navigations.pushArtistDetailScreen(commonState.componentIds[commonState.componentIds.length - 1]?.id!, {
          id: String(artist.id),
          name: artist.name,
        })
        return
      }
      jumpSearch(artist.name)
    },
    [musicInfo]
  )

  const handleAlbumPress = useCallback(() => {
    if (!musicInfo) return
    const albumId = (musicInfo.meta as any)?.albumId
    const albumName = musicInfo.meta?.albumName
    if (musicInfo.source === 'wy' && albumId) {
      navigations.pushAlbumDetailScreen(commonState.componentIds[commonState.componentIds.length - 1]?.id!, {
        id: String(albumId),
        name: albumName,
        source: musicInfo.source,
      })
      return
    }
    if (albumName) jumpSearch(`${musicInfo.singer} ${albumName}`)
  }, [musicInfo])

  const singerRender = useMemo(() => {
    if (!musicInfo) return null
    const albumName = musicInfo.meta?.albumName
    const qualityTag = resolveQualityLabel(musicInfo)
    const sourceTag = SOURCE_BADGES[musicInfo.source] || String(musicInfo.source).toUpperCase()

    const renderArtists = () => {
      if (musicInfo.artists?.length) {
        return musicInfo.artists.map((artist, index) => (
          <TouchableOpacity key={artist.id || index} onPress={() => handleArtistPress(artist)}>
            <Text style={styles.singerText} size={13} color={c.muted}>
              {artist.name}
              {index < (musicInfo.artists?.length ?? 0) - 1 ? ' / ' : ''}
            </Text>
          </TouchableOpacity>
        ))
      }
      return (
        <TouchableOpacity onPress={() => handleArtistPress({ name: musicInfo.singer })}>
          <Text numberOfLines={1} size={13} color={c.muted}>
            {musicInfo.singer || '未知歌手'}
          </Text>
        </TouchableOpacity>
      )
    }

    return (
      <View style={styles.metaRow}>
        <View style={styles.singerContainer}>
          {renderArtists()}
          {albumName ? (
            <TouchableOpacity style={{ flexShrink: 1 }} onPress={handleAlbumPress}>
              <Text numberOfLines={1} size={13} color={c.muted}>
                {` · ${albumName}`}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.badgesRow}>
          <View style={[styles.badgeChip, { backgroundColor: c.accentSoft, borderColor: c.glassLine }]}>
            <Text size={10} color={c.accent} style={{ fontWeight: '700' }}>
              {sourceTag}
            </Text>
          </View>
          {qualityTag ? (
            <View style={[styles.badgeChip, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
              <Text size={10} color={c.muted} style={{ fontWeight: '600' }}>
                {qualityTag}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    )
  }, [musicInfo, c, handleArtistPress, handleAlbumPress])

  return (
    <View style={styles.titleContent}>
      {musicInfo ? (
        <>
          <View style={styles.titleRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Marquee style={styles.title} size={21}>
                {musicInfo.name}
                {musicInfo.alias ? <Text color={theme['c-font-label']}> ({musicInfo.alias})</Text> : null}
              </Marquee>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={inLove ? '取消喜欢' : '喜欢这首歌'}
              onPress={handleToggleLove}
              style={[styles.loveBtn, { backgroundColor: inLove ? c.accentSoft : c.glass }]}
            >
              <Icon name={inLove ? 'love-filled' : 'love'} size={18} color={inLove ? c.accent : c.muted} />
            </TouchableOpacity>
          </View>
          {singerRender}
        </>
      ) : null}
    </View>
  )
}

export default memo(({ compact = false }: { compact?: boolean }) => {
  const c = useFlowColors()
  const playMusicInfo = usePlayMusicInfo()
  const musicInfo = playMusicInfo.musicInfo
    ? ('progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo : playMusicInfo.musicInfo)
    : null
  const popupRef = useRef<SettingPopupType>(null)
  const landscapeImmersionSettingPopupRef = useRef<LandscapeImmersionSettingPopupType>(null)
  const statusBarHeight = useStatusbarHeight()
  const back = () => {
    void pop(commonState.componentIds[commonState.componentIds.length - 1]?.id!)
  }
  const showSetting = () => {
    popupRef.current?.show()
  }
  const showLandscapeImmersionSetting = () => {
    landscapeImmersionSettingPopupRef.current?.show()
  }
  return (
    <View
      style={{ height: HEADER_HEIGHT + statusBarHeight, paddingTop: statusBarHeight }}
      nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_header}
    >
      <StatusBar />
      <View style={styles.grabberWrap} pointerEvents="none">
        <View style={[styles.grabber, { backgroundColor: c.muted }]} />
      </View>
      <View style={styles.container}>
        <Btn icon="chevron-left" color={c.text} onPress={back} />
        <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 6, minWidth: 0 }}>
          {compact && musicInfo ? (
            <>
              <Text size={14} numberOfLines={1} color={c.text} style={{ fontWeight: '700' }}>
                {musicInfo.name}
              </Text>
              <Text size={11} numberOfLines={1} color={c.muted}>
                {musicInfo.singer || '未知歌手'}
              </Text>
            </>
          ) : (
            <Text size={12} color={c.muted} style={{ fontWeight: '600' }}>
              正在播放
            </Text>
          )}
        </View>
        <View style={styles.headerAction}>
          <DesktopLyricBtn />
        </View>
        <Btn icon="svg:landscape-immersion" color={c.text} onPress={showLandscapeImmersionSetting} />
        <TimeoutExitBtn />
        <Btn icon="slider" color={c.text} onPress={showSetting} />
      </View>
      <SettingPopup ref={popupRef} direction="vertical" />
      <LandscapeImmersionSettingPopup ref={landscapeImmersionSettingPopupRef} />
    </View>
  )
})

const styles = StyleSheet.create({
  grabberWrap: {
    position: 'absolute',
    top: 4,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    opacity: 0.35,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
  },
  headerAction: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleContent: {
    paddingHorizontal: 2,
    paddingTop: 6,
    paddingBottom: 10,
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  loveBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  title: {
    fontWeight: '700',
    marginBottom: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  singerContainer: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
  },
  singerText: {
    paddingRight: 2,
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  badgeChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 0.5,
  },
})
