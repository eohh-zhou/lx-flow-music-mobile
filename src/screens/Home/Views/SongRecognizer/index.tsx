import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Easing,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'
import { useNavActiveId } from '@/store/common/hook'
import { playOnlineList } from '@/core/list'
import { pause } from '@/core/player/player'
import { addTempPlayList } from '@/core/player/tempPlayList'
import playerState from '@/store/player/state'
import { setSearchText } from '@/core/search/search'
import { confirmDialog, toast } from '@/utils/tools'
import {
  captureAudioSnapshot,
  isAudioRecognizerAvailable,
  isInternalAudioCaptureSupportedInBinary,
  isNativeRecognizerEngineSupported,
  recognizeCurrentBufferNative,
  startAudioCapture,
  stopAudioCapture,
  subscribeAudioLevel,
} from '@/utils/nativeModules/audioRecognizer'
import {
  disableFloatingInternalRecognizer,
  enableFloatingInternalRecognizer,
  enableFloatingMicRecognizer,
  refreshFloatingCapabilities,
  setFloatingEngineMode,
  startFloatingRecognition,
  useFloatingRecognizerState,
} from '@/core/songRecognizer/floatingController'
import { decodePcm16LeBase64 } from '@/core/songRecognizer/fft'
import {
  formatOffsetTime,
  RECOGNITION_STAGE_MS,
  recognizePcmDualEngine,
  resolvePlayableMusic,
} from '@/core/songRecognizer/service'
import {
  clearRecognitionHistory,
  getCachedRecognitionHistory,
  loadRecognitionHistory,
  recordRecognitionHistory,
  removeRecognitionHistoryItem,
  subscribeRecognitionHistory,
} from '@/core/songRecognizer/history'
import type {
  RecognitionEngineMode,
  RecognitionHistoryItem,
  RecognizedTrack,
} from '@/core/songRecognizer/types'

type UiPhase = 'idle' | 'listening' | 'success' | 'no_match' | 'error'

const WAVE_WEIGHTS = [0.42, 0.72, 0.94, 0.62, 1.0, 0.68, 0.9, 0.65, 0.44]
const ENGINE_OPTIONS: ReadonlyArray<{ id: RecognitionEngineMode; label: string; desc: string }> = [
  { id: 'dual', label: '双引擎', desc: '网易云 + Shazam 并行' },
  { id: 'netease', label: '网易云', desc: '华语 / 抖音热歌更强' },
  { id: 'shazam', label: 'Shazam', desc: '欧美 / 日韩国际曲库' },
]

const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const formatRelativeTime = (ts: number): string => {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

const getEngineBadge = (track: RecognizedTrack): string => {
  if (track.wySongId && track.shazamKey) return '网易云 · Shazam 双确认'
  return track.engine === 'netease' ? '网易云曲库' : 'Shazam 曲库'
}

export default () => {
  const c = useFlowColors()
  const activeNavId = useNavActiveId()
  const addModalRef = useRef<MusicAddModalType>(null)

  const [engineMode, setEngineMode] = useState<RecognitionEngineMode>('dual')
  const [phase, setPhase] = useState<UiPhase>('idle')
  const [stageIndex, setStageIndex] = useState(0)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [lowVolumeWarn, setLowVolumeWarn] = useState(false)
  const [statusText, setStatusText] = useState('点击开始听歌识曲')
  const [hintText, setHintText] = useState('靠近音源效果更佳，支持 3~13 秒原生极速渐进识别')
  const [errorMsg, setErrorMsg] = useState('')
  const [results, setResults] = useState<RecognizedTrack[]>([])
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [resolvingAction, setResolvingAction] = useState<string | null>(null)
  const [floatingBusy, setFloatingBusy] = useState(false)
  const [history, setHistory] = useState<RecognitionHistoryItem[]>(() => getCachedRecognitionHistory())
  const floatingState = useFloatingRecognizerState()
  const lastAppliedFloatingTsRef = useRef(0)

  const sessionIdRef = useRef(0)
  const isListeningRef = useRef(false)
  const inFlightStageRef = useRef(false)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const maxPeakRef = useRef(0)
  const playableCacheRef = useRef<Map<string, LX.Music.MusicInfoOnline>>(new Map())

  const pulse1 = useRef(new Animated.Value(0)).current
  const pulse2 = useRef(new Animated.Value(0)).current
  const pulse3 = useRef(new Animated.Value(0)).current
  const levelAnim = useRef(new Animated.Value(1)).current
  const pulseLoopsRef = useRef<Animated.CompositeAnimation[]>([])

  const selectedTrack = results[selectedIdx] ?? results[0] ?? null

  const clearScheduledTimers = useCallback(() => {
    for (const timer of timersRef.current) {
      clearTimeout(timer)
    }
    timersRef.current = []
  }, [])

  const stopPulseAnimation = useCallback(() => {
    for (const anim of pulseLoopsRef.current) {
      anim.stop()
    }
    pulseLoopsRef.current = []
    pulse1.setValue(0)
    pulse2.setValue(0)
    pulse3.setValue(0)
    Animated.spring(levelAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 20,
      bounciness: 4,
    }).start()
  }, [levelAnim, pulse1, pulse2, pulse3])

  const startPulseAnimation = useCallback(() => {
    stopPulseAnimation()
    const makeLoop = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 2100,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      )
    const loops = [makeLoop(pulse1, 0), makeLoop(pulse2, 700), makeLoop(pulse3, 1400)]
    pulseLoopsRef.current = loops
    loops.forEach((l) => l.start())
  }, [pulse1, pulse2, pulse3, stopPulseAnimation])

  const stopSession = useCallback(
    async (nextPhase?: UiPhase) => {
      sessionIdRef.current += 1
      isListeningRef.current = false
      inFlightStageRef.current = false
      clearScheduledTimers()
      stopPulseAnimation()
      setLevel(0)
      setLowVolumeWarn(false)
      await stopAudioCapture().catch(() => {})
      if (nextPhase) {
        setPhase(nextPhase)
        if (nextPhase === 'idle') {
          setStatusText('点击开始听歌识曲')
          setHintText('靠近音源效果更佳，支持 3~13 秒原生极速渐进识别')
        }
      }
    },
    [clearScheduledTimers, stopPulseAnimation]
  )

  useEffect(() => {
    void loadRecognitionHistory().then(setHistory)
    const unsubHistory = subscribeRecognitionHistory(() => {
      setHistory([...getCachedRecognitionHistory()])
    })
    return () => {
      unsubHistory()
    }
  }, [])

  // Keep floating recognizer engine mode synced with page selection
  useEffect(() => {
    setFloatingEngineMode(engineMode)
  }, [engineMode])

  // Refresh overlay/projection state when returning from Android permission settings
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void refreshFloatingCapabilities()
      }
    })
    return () => sub.remove()
  }, [])

  // Surface latest song recognized via floating internal-audio bubble directly into result card
  useEffect(() => {
    if (
      floatingState.lastRecognizedAt > 0 &&
      floatingState.lastRecognizedAt !== lastAppliedFloatingTsRef.current &&
      floatingState.lastTracks.length > 0
    ) {
      lastAppliedFloatingTsRef.current = floatingState.lastRecognizedAt
      setResults(floatingState.lastTracks)
      setSelectedIdx(0)
      setPhase('success')
      setStatusText(
        floatingState.lastCaptureSource === 'mic' ? '悬浮外放识别成功' : '悬浮内录识别成功'
      )
      const secText =
        floatingState.lastElapsedMs > 0
          ? ` · 匹配耗时 ${(floatingState.lastElapsedMs / 1000).toFixed(1)}s`
          : ''
      setHintText(`共匹配到 ${floatingState.lastTracks.length} 个候选结果${secText}`)
      setErrorMsg('')
    }
  }, [
    floatingState.lastCaptureSource,
    floatingState.lastElapsedMs,
    floatingState.lastRecognizedAt,
    floatingState.lastTracks,
  ])

  // Subscribe to native microphone RMS audio levels
  useEffect(() => {
    const unsub = subscribeAudioLevel((ev) => {
      if (!isListeningRef.current || ev.source === 'internal') return
      const nextLevel = Math.max(0, Math.min(1, Number(ev.level) || 0))
      const peak = Math.max(0, Math.min(1, Number(ev.peak) || 0))
      if (peak > maxPeakRef.current) maxPeakRef.current = peak
      setLevel(nextLevel)
      setElapsedMs(Math.max(0, Math.round(Number(ev.elapsedMs) || 0)))
      if (ev.elapsedMs > 2600 && maxPeakRef.current < 0.015) {
        setLowVolumeWarn(true)
      } else if (peak >= 0.025) {
        setLowVolumeWarn(false)
      }
      Animated.timing(levelAnim, {
        toValue: 1 + nextLevel * 0.16,
        duration: 85,
        useNativeDriver: true,
      }).start()
    })
    return () => {
      unsub()
    }
  }, [levelAnim])

  // Always release microphone when leaving this page or unmounting
  useEffect(() => {
    if (activeNavId !== 'nav_song_recognizer' && isListeningRef.current) {
      void stopSession('idle')
    }
  }, [activeNavId, stopSession])

  useEffect(() => {
    return () => {
      void stopSession()
    }
  }, [stopSession])

  useEffect(() => {
    const onBack = () => {
      if (activeNavId !== 'nav_song_recognizer') return false
      if (isListeningRef.current) {
        void stopSession('idle')
        return true
      }
      return false
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack)
    return () => sub.remove()
  }, [activeNavId, stopSession])

  const startSession = useCallback(async () => {
    if (!isAudioRecognizerAvailable()) {
      setPhase('error')
      setErrorMsg('当前安装包未包含原生麦克风模块，请更新到最新版本后使用。')
      return
    }

    // Pause active music playback so we don't recognize our own speaker output
    if (playerState.isPlay) {
      void pause()
    }

    await stopSession()
    const seq = ++sessionIdRef.current
    maxPeakRef.current = 0
    setErrorMsg('')
    setResults([])
    setSelectedIdx(0)
    setStageIndex(0)
    setElapsedMs(0)
    setLowVolumeWarn(false)
    setPhase('listening')
    setStatusText('正在聆听周围音乐…')
    setHintText('保持麦克风靠近声音来源，无需中断')

    try {
      await startAudioCapture()
    } catch (err: any) {
      if (sessionIdRef.current !== seq) return
      setPhase('error')
      setErrorMsg(err?.message || '无法启动麦克风录音，请检查麦克风权限')
      setStatusText('启动录音失败')
      return
    }

    if (sessionIdRef.current !== seq) {
      await stopAudioCapture().catch(() => {})
      return
    }

    isListeningRef.current = true
    startPulseAnimation()

    const activeMode = engineMode
    const useNativeEngine = isNativeRecognizerEngineSupported()
    const runStage = async (idx: number) => {
      if (sessionIdRef.current !== seq || !isListeningRef.current) return
      const isFinal = idx === RECOGNITION_STAGE_MS.length - 1
      if (inFlightStageRef.current && !isFinal) return
      inFlightStageRef.current = true
      setStageIndex(idx + 1)
      setStatusText(
        idx === 0
          ? '正在快速捕捉旋律特征…'
          : isFinal
            ? '正在进行最终深度匹配…'
            : `正在匹配曲库 (${idx + 1}/${RECOGNITION_STAGE_MS.length})…`
      )
      setHintText(
        activeMode === 'dual'
          ? '网易云 + Shazam 原生双引擎并行识别中，录音持续进行'
          : activeMode === 'netease'
            ? '正在使用网易云音频指纹引擎识别…'
            : '正在使用 Shazam 音频指纹引擎识别…'
      )

      try {
        let tracks: RecognizedTrack[] = []
        let allErrored = false
        let errorSummary = ''
        let matchElapsedMs = 0

        if (useNativeEngine) {
          const nativeRes = await recognizeCurrentBufferNative(activeMode, 15000)
          if (sessionIdRef.current !== seq || !isListeningRef.current) return
          if (nativeRes.tooShort) {
            if (isFinal) {
              await stopSession('no_match')
              setStatusText('采集到的音频过短')
              setHintText('请确认手机麦克风未被占用，点击重试')
            }
            return
          }
          tracks = Array.isArray(nativeRes.tracks) ? nativeRes.tracks : []
          allErrored = Boolean(nativeRes.allErrored)
          errorSummary = nativeRes.errorSummary || ''
          matchElapsedMs = Number(nativeRes.elapsedMs) || 0
        } else {
          await new Promise<void>((resolve) => setTimeout(resolve, 25))
          if (sessionIdRef.current !== seq || !isListeningRef.current) return
          const snapshot = await captureAudioSnapshot(15000)
          if (sessionIdRef.current !== seq || !isListeningRef.current) return
          const samples = decodePcm16LeBase64(snapshot.pcmBase64)
          if (samples.length < 16000 * 2) {
            if (isFinal) {
              await stopSession('no_match')
              setStatusText('采集到的音频过短')
              setHintText('请确认手机麦克风未被占用，点击重试')
            }
            return
          }
          const t0 = Date.now()
          const jsRes = await recognizePcmDualEngine(samples, activeMode)
          if (sessionIdRef.current !== seq || !isListeningRef.current) return
          tracks = jsRes.tracks
          allErrored = jsRes.attempts.length > 0 && jsRes.attempts.every((a) => Boolean(a.error))
          errorSummary = jsRes.attempts.map((a) => a.error).filter(Boolean).join('；')
          matchElapsedMs = Date.now() - t0
        }

        if (tracks.length > 0) {
          await stopSession('success')
          setResults(tracks)
          setSelectedIdx(0)
          setStatusText('识别成功')
          const costStr = matchElapsedMs > 0 ? ` · 匹配耗时 ${(matchElapsedMs / 1000).toFixed(1)}s` : ''
          setHintText(`共匹配到 ${tracks.length} 个候选结果${costStr}`)
          void recordRecognitionHistory(tracks[0])
          return
        }

        if (isFinal) {
          await stopSession(allErrored ? 'error' : 'no_match')
          if (allErrored) {
            setErrorMsg(errorSummary || '识曲网络请求失败')
            setStatusText('识曲服务连接异常')
            setHintText('请检查网络后重试，或切换单一识别引擎')
          } else {
            setStatusText('未能识别出这首歌')
            setHintText(
              maxPeakRef.current < 0.015
                ? '环境声音偏小，建议调大外放音量并让手机更靠近扬声器后再试'
                : '可以等到歌曲人声或副歌段落再试一次，或切换另一引擎'
            )
          }
        }
      } catch (err: any) {
        if (sessionIdRef.current !== seq || !isListeningRef.current) return
        if (isFinal) {
          await stopSession('error')
          setErrorMsg(err?.message || '识曲过程发生异常')
          setStatusText('识别中断')
          setHintText('请稍后重试')
        }
      } finally {
        if (sessionIdRef.current === seq) {
          inFlightStageRef.current = false
        }
      }
    }

    RECOGNITION_STAGE_MS.forEach((delayMs, idx) => {
      const timer = setTimeout(() => {
        void runStage(idx)
      }, delayMs)
      timersRef.current.push(timer)
    })
  }, [engineMode, startPulseAnimation, stopSession])

  const handleToggleListen = useCallback(() => {
    if (isListeningRef.current) {
      void stopSession('idle')
    } else {
      void startSession()
    }
  }, [startSession, stopSession])

  const getOrResolvePlayable = useCallback(async (track: RecognizedTrack) => {
    const cacheKey = `${track.id}_${track.wySongId || ''}`
    const cached = playableCacheRef.current.get(cacheKey)
    if (cached) return cached
    const matched = await resolvePlayableMusic(track)
    if (matched) playableCacheRef.current.set(cacheKey, matched)
    return matched
  }, [])

  const handlePlayTrack = useCallback(
    async (track: RecognizedTrack) => {
      if (resolvingAction) return
      setResolvingAction(`play_${track.id}`)
      try {
        const musicInfo = await getOrResolvePlayable(track)
        if (!musicInfo) {
          toast('未在在线音源中匹配到可播放曲目，已为你跳转到搜索页')
          setSearchText(`${track.title} ${track.artist === '未知歌手' ? '' : track.artist}`.trim())
          setNavActiveId('nav_search')
          return
        }
        await playOnlineList('song_recognizer', [musicInfo], 0)
        toast(`正在播放《${musicInfo.name}》`)
      } catch (err: any) {
        toast(err?.message || '播放失败，请稍后重试')
      } finally {
        setResolvingAction(null)
      }
    },
    [getOrResolvePlayable, resolvingAction]
  )

  const handleQueueTrack = useCallback(
    async (track: RecognizedTrack) => {
      if (resolvingAction) return
      setResolvingAction(`queue_${track.id}`)
      try {
        const musicInfo = await getOrResolvePlayable(track)
        if (!musicInfo) {
          toast('暂未匹配到可插队的在线音源')
          return
        }
        addTempPlayList([{ listId: 'song_recognizer', musicInfo, isTop: true }])
        toast(`《${musicInfo.name}》已加入下一首播放`)
      } catch (err: any) {
        toast(err?.message || '加入下一首失败')
      } finally {
        setResolvingAction(null)
      }
    },
    [getOrResolvePlayable, resolvingAction]
  )

  const handleCollectTrack = useCallback(
    async (track: RecognizedTrack) => {
      if (resolvingAction) return
      setResolvingAction(`collect_${track.id}`)
      try {
        const musicInfo = await getOrResolvePlayable(track)
        if (!musicInfo) {
          toast('暂未匹配到可收藏的在线音源')
          return
        }
        addModalRef.current?.show({ musicInfo, listId: 'song_recognizer', isMove: false })
      } catch (err: any) {
        toast(err?.message || '打开收藏歌单失败')
      } finally {
        setResolvingAction(null)
      }
    },
    [getOrResolvePlayable, resolvingAction]
  )

  const handleSearchMore = useCallback((track: RecognizedTrack) => {
    const query = `${track.title} ${track.artist === '未知歌手' ? '' : track.artist}`.trim()
    setSearchText(query)
    setNavActiveId('nav_search')
  }, [])

  const handleClearHistory = useCallback(() => {
    void confirmDialog({
      message: '确定清空全部听歌识曲历史记录吗？',
      confirmButtonText: '清空',
    }).then((confirmed) => {
      if (!confirmed) return
      void clearRecognitionHistory()
      toast('已清空识曲历史')
    })
  }, [])

  const isFloatingRunning =
    floatingState.overlayVisible && (floatingState.projectionActive || floatingState.serviceActive)

  const handleToggleFloatingInternal = useCallback(async () => {
    if (floatingBusy) return
    if (isFloatingRunning) {
      setFloatingBusy(true)
      try {
        await disableFloatingInternalRecognizer()
        toast('已关闭悬浮识曲球')
      } finally {
        setFloatingBusy(false)
      }
      return
    }

    if (!isInternalAudioCaptureSupportedInBinary()) {
      toast('当前安装包未包含手机内录模块，请更新到最新版本后使用')
      return
    }
    if (!floatingState.supported) {
      toast('手机内录识曲需要 Android 10 及以上系统，可使用右侧「外放悬浮球」')
      return
    }

    setFloatingBusy(true)
    try {
      const outcome = await enableFloatingInternalRecognizer()
      if (outcome === 'needs_overlay_permission') {
        toast('请先在系统设置中开启「显示在其他应用上层」权限，返回后再点一次即可')
      } else if (outcome === 'cancelled') {
        toast('已取消内录授权')
      } else if (outcome === 'started') {
        toast('悬浮内录识曲球已开启，切到短视频 App 点悬浮球即可后台识别')
      }
    } catch (err: any) {
      toast(err?.message || '开启悬浮内录识曲失败')
    } finally {
      setFloatingBusy(false)
    }
  }, [floatingBusy, floatingState.supported, isFloatingRunning])

  const handleStartFloatingMicOnly = useCallback(async () => {
    if (floatingBusy) return
    setFloatingBusy(true)
    try {
      const outcome = await enableFloatingMicRecognizer()
      if (outcome === 'needs_overlay_permission') {
        toast('请先在系统设置中开启「显示在其他应用上层」权限，返回后再点一次即可')
      } else {
        toast('外放悬浮识曲球已开启，随时点悬浮球即可识曲')
      }
    } catch (err: any) {
      toast(err?.message || '开启外放悬浮球失败')
    } finally {
      setFloatingBusy(false)
    }
  }, [floatingBusy])

  const renderPulseRing = (animVal: Animated.Value, key: string) => {
    const scale = animVal.interpolate({ inputRange: [0, 1], outputRange: [1, 2.25] })
    const opacity = animVal.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.42, 0] })
    return (
      <Animated.View
        key={key}
        pointerEvents="none"
        style={[
          styles.pulseRing,
          {
            borderColor: c.accent,
            backgroundColor: c.accentSoft,
            opacity,
            transform: [{ scale }],
          },
        ]}
      />
    )
  }

  const secondsDisplay = useMemo(() => (elapsedMs / 1000).toFixed(1), [elapsedMs])

  return (
    <>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
        {/* 引擎切换胶囊 */}
        <View style={[styles.modeBar, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          {ENGINE_OPTIONS.map((opt) => {
            const active = engineMode === opt.id
            return (
              <TouchableOpacity
                key={opt.id}
                disabled={phase === 'listening'}
                onPress={() => setEngineMode(opt.id)}
                hitSlop={HIT_SLOP}
                style={[
                  styles.modeChip,
                  active && { backgroundColor: c.accent },
                  phase === 'listening' && !active && { opacity: 0.45 },
                ]}
              >
                <Text
                  size={12}
                  color={active ? c.onAccent : c.text}
                  style={{ fontWeight: active ? '700' : '500' }}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>

        {/* 核心声波识别雷达舞台 */}
        <View style={[styles.stageCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <View style={styles.radarWrap}>
            {phase === 'listening' ? (
              <>
                {renderPulseRing(pulse1, 'p1')}
                {renderPulseRing(pulse2, 'p2')}
                {renderPulseRing(pulse3, 'p3')}
              </>
            ) : null}

            <Animated.View style={{ transform: [{ scale: levelAnim }] }}>
              <TouchableOpacity
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={phase === 'listening' ? '停止听歌识曲' : '开始听歌识曲'}
                onPress={handleToggleListen}
                style={[
                  styles.radarButton,
                  {
                    backgroundColor: phase === 'listening' ? c.accent : c.accentSoft,
                    borderColor: c.accent,
                  },
                ]}
              >
                <SvgIcon
                  name="mic-wave"
                  size={42}
                  color={phase === 'listening' ? c.onAccent : c.accent}
                />
                <Text
                  size={12}
                  color={phase === 'listening' ? c.onAccent : c.accent}
                  style={{ fontWeight: '700', marginTop: 4 }}
                >
                  {phase === 'listening' ? '点击停止' : '点击识曲'}
                </Text>
              </TouchableOpacity>
            </Animated.View>
          </View>

          {/* 9 柱实时音量均衡波形 */}
          <View style={styles.waveRow}>
            {WAVE_WEIGHTS.map((weight, idx) => {
              const dynamicHeight =
                phase === 'listening'
                  ? Math.max(6, Math.round((0.14 + level * 0.86) * weight * 30))
                  : Math.round(6 + weight * 6)
              return (
                <View
                  key={idx}
                  style={[
                    styles.waveBar,
                    {
                      height: dynamicHeight,
                      backgroundColor: phase === 'listening' ? c.accent : c.muted,
                      opacity: phase === 'listening' ? 0.55 + weight * 0.45 : 0.35,
                    },
                  ]}
                />
              )
            })}
          </View>

          {/* 状态与阶段提示 */}
          <Text size={16} color={c.text} style={{ fontWeight: '700', textAlign: 'center' }}>
            {statusText}
            {phase === 'listening' ? ` · ${secondsDisplay}s` : ''}
          </Text>
          <Text
            size={12}
            color={lowVolumeWarn ? c.accent : c.muted}
            style={{ textAlign: 'center', lineHeight: 18, paddingHorizontal: 10 }}
          >
            {lowVolumeWarn
              ? '声音偏小，请靠近音源或稍微调大外放音量'
              : errorMsg || hintText}
          </Text>

          {phase === 'listening' ? (
            <View style={styles.stageDotsRow}>
              {RECOGNITION_STAGE_MS.map((ms, idx) => {
                const done = stageIndex > idx
                return (
                  <View key={ms} style={styles.stagePillWrap}>
                    <View
                      style={[
                        styles.stageDot,
                        { backgroundColor: done ? c.accent : c.line },
                      ]}
                    />
                    <Text size={10} color={done ? c.accent : c.muted}>
                      {Math.round(ms / 1000)}s
                    </Text>
                  </View>
                )
              })}
            </View>
          ) : phase === 'no_match' || phase === 'error' ? (
            <TouchableOpacity
              onPress={() => {
                void startSession()
              }}
              style={[styles.retryBtn, { backgroundColor: c.accent }]}
            >
              <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                再试一次
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* 刷短视频专用：手机内录悬浮球识曲卡片 */}
        <View style={[styles.floatingCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <View style={styles.floatingHead}>
            <View style={[styles.floatingIconWrap, { backgroundColor: c.accentSoft }]}>
              <SvgIcon name="landscape-immersion" size={20} color={c.accent} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text size={15} color={c.text} style={{ fontWeight: '700' }}>
                  悬浮内录识曲
                </Text>
                <View
                  style={[
                    styles.floatingStatusPill,
                    {
                      backgroundColor: isFloatingRunning
                        ? 'rgba(16, 185, 129, 0.14)'
                        : c.card,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.floatingDot,
                      {
                        backgroundColor: isFloatingRunning ? '#10B981' : c.muted,
                      },
                    ]}
                  />
                  <Text
                    size={10}
                    color={isFloatingRunning ? '#10B981' : c.muted}
                    style={{ fontWeight: '600' }}
                  >
                    {floatingState.isListening
                      ? floatingState.captureSource === 'mic'
                        ? '外放识别中'
                        : '内录识别中'
                      : isFloatingRunning
                        ? floatingState.micOnlyMode
                          ? '外放运行中'
                          : '内录运行中'
                        : '刷短视频专用'}
                  </Text>
                </View>
              </View>
              <Text size={11} color={c.muted} numberOfLines={2}>
                后台原生全速识曲，刷抖音 / B 站 / 小红书戴耳机点悬浮球秒出结果，限制内录应用自动切外放
              </Text>
            </View>
          </View>

          {floatingState.statusMessage ? (
            <Text size={11} color={c.accent} numberOfLines={2} style={{ marginTop: -2 }}>
              {floatingState.statusMessage}
            </Text>
          ) : null}

          <View style={styles.floatingBtnRow}>
            <TouchableOpacity
              activeOpacity={0.84}
              disabled={floatingBusy}
              onPress={() => {
                void handleToggleFloatingInternal()
              }}
              style={[
                styles.floatingPrimaryBtn,
                {
                  backgroundColor: isFloatingRunning ? c.card : c.accent,
                  borderColor: isFloatingRunning ? c.line : c.accent,
                },
              ]}
            >
              {floatingBusy ? (
                <ActivityIndicator
                  size="small"
                  color={isFloatingRunning ? c.text : c.onAccent}
                />
              ) : (
                <Text
                  size={13}
                  color={isFloatingRunning ? c.text : c.onAccent}
                  style={{ fontWeight: '700' }}
                >
                  {isFloatingRunning ? '关闭悬浮识曲球' : '开启悬浮内录识曲'}
                </Text>
              )}
            </TouchableOpacity>

            {isFloatingRunning ? (
              <TouchableOpacity
                activeOpacity={0.84}
                disabled={floatingState.isListening}
                onPress={() => {
                  void startFloatingRecognition()
                }}
                style={[styles.floatingSecondaryBtn, { backgroundColor: c.accentSoft }]}
              >
                <Text size={13} color={c.accent} style={{ fontWeight: '700' }}>
                  {floatingState.isListening ? '识别中…' : '立即识曲'}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                activeOpacity={0.84}
                disabled={floatingBusy}
                onPress={() => {
                  void handleStartFloatingMicOnly()
                }}
                style={[styles.floatingSecondaryBtn, { backgroundColor: c.accentSoft }]}
              >
                <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
                  外放悬浮球
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <Text size={10} color={c.muted} style={{ lineHeight: 15 }}>
            Android 14+ 默认全屏内录；若目标应用主动禁止系统内录，悬浮球将在 1.8 秒后自动切换外放麦克风拾音。
          </Text>
        </View>

        {/* 识别结果高亮卡片 */}
        {selectedTrack ? (
          <View style={[styles.resultCard, { backgroundColor: c.glass, borderColor: c.accent }]}>
            <View style={styles.resultTopRow}>
              <Image url={selectedTrack.cover} style={styles.resultCover} />
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Text size={17} color={c.text} style={{ fontWeight: '700' }} numberOfLines={2}>
                  {selectedTrack.title}
                </Text>
                <Text size={13} color={c.muted} numberOfLines={1}>
                  {selectedTrack.artist}
                  {selectedTrack.album ? ` · ${selectedTrack.album}` : ''}
                </Text>
                <View style={styles.badgeRow}>
                  <View style={[styles.metaBadge, { backgroundColor: c.accentSoft }]}>
                    <Text size={10} color={c.accent} style={{ fontWeight: '700' }}>
                      {getEngineBadge(selectedTrack)}
                    </Text>
                  </View>
                  {selectedTrack.offsetSeconds != null ? (
                    <View style={[styles.metaBadge, { backgroundColor: c.card }]}>
                      <Text size={10} color={c.muted}>
                        匹配于 {formatOffsetTime(selectedTrack.offsetSeconds)}
                      </Text>
                    </View>
                  ) : null}
                  {selectedTrack.releaseYear ? (
                    <View style={[styles.metaBadge, { backgroundColor: c.card }]}>
                      <Text size={10} color={c.muted}>
                        {selectedTrack.releaseYear}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </View>

            {selectedTrack.lyricSnippet ? (
              <View style={[styles.lyricBox, { backgroundColor: c.card }]}>
                <Text size={11} color={c.muted} style={{ lineHeight: 17 }} numberOfLines={3}>
                  {selectedTrack.lyricSnippet}
                </Text>
              </View>
            ) : null}

            {/* 4 大一键联动操作 */}
            <View style={styles.actionRow}>
              <TouchableOpacity
                disabled={Boolean(resolvingAction)}
                onPress={() => {
                  void handlePlayTrack(selectedTrack)
                }}
                style={[styles.primaryActionBtn, { backgroundColor: c.accent }]}
              >
                {resolvingAction === `play_${selectedTrack.id}` ? (
                  <ActivityIndicator size="small" color={c.onAccent} />
                ) : (
                  <>
                    <Icon name="play" size={13} color={c.onAccent} />
                    <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                      立即播放
                    </Text>
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                disabled={Boolean(resolvingAction)}
                onPress={() => {
                  void handleQueueTrack(selectedTrack)
                }}
                style={[styles.secondaryActionBtn, { backgroundColor: c.card }]}
              >
                {resolvingAction === `queue_${selectedTrack.id}` ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <>
                    <SvgIcon name="queue" size={15} color={c.text} />
                    <Text size={12} color={c.text} style={{ fontWeight: '600' }}>
                      下一首
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <View style={styles.actionRow}>
              <TouchableOpacity
                disabled={Boolean(resolvingAction)}
                onPress={() => {
                  void handleCollectTrack(selectedTrack)
                }}
                style={[styles.secondaryActionBtn, { backgroundColor: c.card }]}
              >
                {resolvingAction === `collect_${selectedTrack.id}` ? (
                  <ActivityIndicator size="small" color={c.accent} />
                ) : (
                  <>
                    <Icon name="add-music" size={14} color={c.text} />
                    <Text size={12} color={c.text} style={{ fontWeight: '600' }}>
                      收藏到歌单
                    </Text>
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleSearchMore(selectedTrack)}
                style={[styles.secondaryActionBtn, { backgroundColor: c.card }]}
              >
                <Icon name="search-2" size={13} color={c.text} />
                <Text size={12} color={c.text} style={{ fontWeight: '600' }}>
                  搜索更多版本
                </Text>
              </TouchableOpacity>
            </View>

            {/* 多版本候选切换 */}
            {results.length > 1 ? (
              <View style={[styles.altBlock, { borderTopColor: c.line }]}>
                <Text size={11} color={c.muted} style={{ marginBottom: 8 }}>
                  其他候选匹配（点击切换）：
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {results.map((item, idx) => {
                    const active = idx === selectedIdx
                    return (
                      <TouchableOpacity
                        key={item.id}
                        onPress={() => setSelectedIdx(idx)}
                        style={[
                          styles.altChip,
                          {
                            backgroundColor: active ? c.accentSoft : c.card,
                            borderColor: active ? c.accent : c.line,
                          },
                        ]}
                      >
                        <Text
                          size={11}
                          color={active ? c.accent : c.text}
                          style={{ fontWeight: active ? '700' : '500' }}
                          numberOfLines={1}
                        >
                          {item.title}
                          {item.album ? ` · ${item.album}` : ''}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 识曲历史记录 */}
        <View style={styles.historyHeader}>
          <Text size={17} color={c.text} style={{ fontWeight: '700' }}>
            识曲历史{history.length ? ` · ${history.length}` : ''}
          </Text>
          {history.length > 0 ? (
            <TouchableOpacity onPress={handleClearHistory} hitSlop={HIT_SLOP} style={styles.clearBtn}>
              <Text size={12} color={c.muted}>
                清空历史
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {history.length > 0 ? (
          <View style={[styles.historyCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            {history.map((item, idx) => (
              <View
                key={item.historyId}
                style={[
                  styles.historyRow,
                  idx > 0 && { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth },
                ]}
              >
                <TouchableOpacity
                  activeOpacity={0.75}
                  onPress={() => {
                    void handlePlayTrack(item)
                  }}
                  style={styles.historyMain}
                >
                  <Image url={item.cover} style={styles.historyCover} />
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <Text size={14} color={c.text} style={{ fontWeight: '600' }} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text size={11} color={c.muted} numberOfLines={1}>
                      {item.artist} · {formatRelativeTime(item.recognizedAt)}
                    </Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`下一首播放 ${item.title}`}
                  onPress={() => {
                    void handleQueueTrack(item)
                  }}
                  style={styles.historyIconBtn}
                >
                  <SvgIcon name="queue" size={16} color={c.muted} />
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`搜索 ${item.title}`}
                  onPress={() => handleSearchMore(item)}
                  style={styles.historyIconBtn}
                >
                  <Icon name="search-2" size={14} color={c.muted} />
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`删除历史 ${item.title}`}
                  onPress={() => {
                    void removeRecognitionHistoryItem(item.historyId)
                  }}
                  style={styles.historyIconBtn}
                >
                  <Icon name="close" size={13} color={c.muted} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : (
          <View style={[styles.emptyHistory, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            <Text size={13} color={c.muted}>
              还没有识曲记录，听到喜欢的旋律随时点上方按钮识别
            </Text>
          </View>
        )}
      </ScrollView>
      <MusicAddModal ref={addModalRef} />
    </>
  )
}

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 42,
    gap: 14,
  },
  modeBar: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  modeChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageCard: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 12,
  },
  radarWrap: {
    width: 220,
    height: 176,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  pulseRing: {
    position: 'absolute',
    width: 118,
    height: 118,
    borderRadius: 59,
    borderWidth: 1.5,
  },
  radarButton: {
    width: 118,
    height: 118,
    borderRadius: 59,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveRow: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  waveBar: {
    width: 4,
    borderRadius: 3,
  },
  stageDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 2,
  },
  stagePillWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stageDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  retryBtn: {
    minHeight: 42,
    paddingHorizontal: 26,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  resultCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  resultTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  resultCover: {
    width: 82,
    height: 82,
    borderRadius: 14,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  metaBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  lyricBox: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryActionBtn: {
    flex: 1.25,
    minHeight: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryActionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  altBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  altChip: {
    maxWidth: 220,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 38,
    marginTop: 2,
  },
  clearBtn: {
    minHeight: 36,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  historyCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
  },
  historyRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  historyMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minWidth: 0,
  },
  historyCover: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  historyIconBtn: {
    width: 38,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyHistory: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  floatingCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 15,
    gap: 11,
  },
  floatingHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  floatingIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  floatingDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  floatingBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  floatingPrimaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  floatingSecondaryBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
