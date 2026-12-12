import { Animated, Easing, StyleSheet, TouchableOpacity, View } from 'react-native'
import { navigations } from '@/navigation'
import { useIsPlay, usePlayerMusicInfo } from '@/store/player/hook'
import { scaleSizeH } from '@/utils/pixelRatio'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { LIST_IDS, NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import Image from '@/components/common/Image'
import { useCallback, useEffect, useRef } from 'react'
import { setLoadErrorPicUrl, setMusicInfo } from '@/core/player/playInfo'

const DISC_SIZE = Math.round(scaleSizeH(46) / 2) * 2
const GROOVE_SIZE = DISC_SIZE - 6
const COVER_SIZE = Math.round((DISC_SIZE * 0.66) / 2) * 2
const SPIN_DURATION_MS = 20000

const styles = StyleSheet.create({
  discOuter: {
    width: DISC_SIZE,
    height: DISC_SIZE,
    borderRadius: DISC_SIZE / 2,
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  discGroove: {
    width: GROOVE_SIZE,
    height: GROOVE_SIZE,
    borderRadius: GROOVE_SIZE / 2,
    backgroundColor: '#121216',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverWrap: {
    width: COVER_SIZE,
    height: COVER_SIZE,
    borderRadius: COVER_SIZE / 2,
    borderWidth: 1,
    borderColor: '#09090B',
    backgroundColor: '#26262C',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: COVER_SIZE - 2,
    height: COVER_SIZE - 2,
    borderRadius: (COVER_SIZE - 2) / 2,
  },
})

export default ({ isHome }: { isHome: boolean }) => {
  const musicInfo = usePlayerMusicInfo()
  const isPlay = useIsPlay()
  const longPressedRef = useRef(false)
  const spinValue = useRef(new Animated.Value(0)).current
  const animRef = useRef<Animated.CompositeAnimation | null>(null)
  const spinningRef = useRef(false)

  const startSpin = useCallback(() => {
    if (spinningRef.current) return
    spinningRef.current = true
    spinValue.stopAnimation((current) => {
      if (!spinningRef.current) return
      const normalized = current >= 1 ? 0 : current
      if (normalized !== current) spinValue.setValue(normalized)
      animRef.current = Animated.timing(spinValue, {
        toValue: 1,
        duration: Math.max(100, Math.round(SPIN_DURATION_MS * (1 - normalized))),
        easing: Easing.linear,
        useNativeDriver: true,
      })
      animRef.current.start(({ finished }) => {
        if (finished && spinningRef.current) {
          spinValue.setValue(0)
          spinningRef.current = false
          startSpin()
        }
      })
    })
  }, [spinValue])

  const stopSpin = useCallback(() => {
    if (!spinningRef.current) return
    spinningRef.current = false
    animRef.current?.stop()
    animRef.current = null
    spinValue.stopAnimation()
  }, [spinValue])

  const prevMusicIdRef = useRef<string | null>(null)

  useEffect(() => {
    const songChanged = prevMusicIdRef.current !== null && prevMusicIdRef.current !== (musicInfo.id ?? null)
    prevMusicIdRef.current = musicInfo.id ?? null
    if (songChanged) {
      stopSpin()
      spinValue.setValue(0)
    }
    if (isPlay && musicInfo.id) {
      startSpin()
    } else {
      stopSpin()
    }
  }, [isPlay, musicInfo.id, spinValue, startSpin, stopSpin])

  useEffect(() => () => stopSpin(), [stopSpin])

  const spin = spinValue.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  })

  const handlePress = () => {
    if (longPressedRef.current) {
      longPressedRef.current = false
      return
    }
    if (!musicInfo.id) return
    navigations.pushPlayDetailScreen(commonState.componentIds[commonState.componentIds.length - 1]?.id!)
  }

  const handleLongPress = () => {
    longPressedRef.current = true
    if (!isHome) return
    const listId = playerState.playMusicInfo.listId
    if (!listId || listId == LIST_IDS.DOWNLOAD) return
    global.app_event.jumpListPosition()
  }

  const handleError = useCallback((url: string | number) => {
    setLoadErrorPicUrl(url as string)
    setMusicInfo({
      pic: null,
    })
  }, [])

  return (
    <TouchableOpacity onLongPress={handleLongPress} onPress={handlePress} activeOpacity={0.7}>
      <Animated.View style={[styles.discOuter, { transform: [{ rotate: spin }] }]}>
        <View style={styles.discGroove}>
          <View style={styles.coverWrap}>
            <Image
              url={musicInfo.pic}
              nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic}
              style={styles.image}
              onError={handleError}
            />
          </View>
        </View>
      </Animated.View>
    </TouchableOpacity>
  )
}
