import { memo, useMemo, useRef, useState } from 'react'
import { View, TouchableWithoutFeedback } from 'react-native'
import { useIsPlay, usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { HEADER_HEIGHT } from './components/Header'
import { useStatusbarHeight } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { createStyle, toast, requestStoragePermission } from '@/utils/tools'
import Menu, { type MenuType, type Menus } from '@/components/common/Menu'
import VinylDisc from '@/components/player/VinylDisc'
import { addTask } from '@/core/download'
import RNFetchBlob from 'rn-fetch-blob'
import { getPicUrl } from '@/core/music/online'
import { getFileExtensionFromUrl } from '@/screens/Home/Views/Mylist/MusicList/download/utils'
import settingState from '@/store/setting/state'

export default memo(({ componentId: _componentId }: { componentId: string }) => {
  const musicInfo = usePlayMusicInfo()
  const resolvedMusic = usePlayerMusicInfo()
  const [coverHeight, setCoverHeight] = useState(0)
  const { width: winWidth, height: winHeight } = useWindowSize()
  const statusBarHeight = useStatusbarHeight()
  const isPlay = useIsPlay()
  const isCoverSpin = useSettingValue('playDetail.isCoverSpin')
  const menuRef = useRef<MenuType>(null)
  const coverRef = useRef<View>(null)
  const [menuVisible, setMenuVisible] = useState(false)

  const discSize = useMemo(() => {
    return Math.min(
      winWidth * 0.80,
      (winHeight - statusBarHeight - HEADER_HEIGHT) * 0.52,
      coverHeight > 0 ? Math.max(120, coverHeight - 12) : Infinity,
    )
  }, [statusBarHeight, winHeight, winWidth, coverHeight])

  const menus = useMemo((): Menus => [
    { action: 'download_song', label: '下载歌曲' },
    { action: 'download_pic', label: '下载封面' },
  ], [])

  const handleLongPress = () => {
    if (!coverRef.current) return
    coverRef.current.measure((_x, _y, w, h, px, py) => {
      setMenuVisible(true)
      requestAnimationFrame(() => {
        menuRef.current?.show({ x: px, y: py, w, h })
      })
    })
  }

  const handleMenuPress = ({ action }: typeof menus[number]) => {
    switch (action) {
      case 'download_song':
        if (musicInfo.musicInfo) {
          const quality = settingState.setting['player.playQuality']
          addTask(musicInfo.musicInfo as LX.Music.MusicInfo, quality)
        }
        break
      case 'download_pic':
        if (musicInfo.musicInfo) {
          void (async () => {
            try {
              const isGranted = await requestStoragePermission()
              if (isGranted === false) {
                toast('没有存储权限，无法下载', 'short')
                return
              }

              toast('正在下载封面...', 'short')
              const picUrl = await getPicUrl({ musicInfo: musicInfo.musicInfo as LX.Music.MusicInfoOnline, isRefresh: true })
              const extension = getFileExtensionFromUrl(picUrl)
              const picBaseDir = RNFetchBlob.fs.dirs.PictureDir || RNFetchBlob.fs.dirs.DownloadDir
              const downloadDir = `${picBaseDir}/LX-N-Music`
              const mInfo = musicInfo.musicInfo as LX.Music.MusicInfo
              const fileName = `${mInfo.name}_${mInfo.singer}.${extension}`.replace(/[\\/:*?"<>|]/g, '_')
              const filePath = `${downloadDir}/${fileName}`

              const exists = await RNFetchBlob.fs.exists(downloadDir)
              if (!exists) {
                try {
                  await RNFetchBlob.fs.mkdir(downloadDir)
                } catch (e) {
                  console.warn('mkdir failed')
                }
              }

              const targetPath = (await RNFetchBlob.fs.exists(downloadDir)) ? filePath : `${picBaseDir}/${fileName}`

              await RNFetchBlob.config({ path: targetPath }).fetch('GET', picUrl)
              await RNFetchBlob.fs.scanFile([{ path: targetPath }])
              toast(`封面已保存到: ${targetPath}`, 'long')
            } catch (err: any) {
              toast(`下载封面失败: ${err.message}`, 'long')
            }
          })()
        }
        break
    }
  }

  return (
    <View style={styles.container} onLayout={({ nativeEvent }) => setCoverHeight(nativeEvent.layout.height)}>
      <TouchableWithoutFeedback onLongPress={handleLongPress}>
        <View ref={coverRef} collapsable={false}>
          <VinylDisc
            size={discSize}
            picUrl={resolvedMusic.pic}
            musicId={resolvedMusic.id || musicInfo.musicInfo?.id}
            isPlaying={isPlay}
            spinEnabled={isCoverSpin}
            nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic}
            showOuterHalo
          />
        </View>
      </TouchableWithoutFeedback>
      {menuVisible && <Menu ref={menuRef} menus={menus} onPress={handleMenuPress} onHide={() => setMenuVisible(false)} />}
    </View>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
    minHeight: 0,
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: '3%',
  },
})
