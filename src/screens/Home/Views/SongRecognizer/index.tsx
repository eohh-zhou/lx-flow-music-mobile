import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Easing,
  Keyboard,
  ScrollView,
  StyleSheet,
  TextInput,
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
  cancelSpeechRecognition,
  captureAudioSnapshot,
  checkSpeechRecognitionAvailable,
  isAudioRecognizerAvailable,
  isInternalAudioCaptureSupportedInBinary,
  isNativeRecognizerEngineSupported,
  isSpeechRecognitionSupportedInBinary,
  launchSpeechRecognitionActivity,
  recognizeCurrentBufferNative,
  startAudioCapture,
  startSpeechRecognition,
  stopAudioCapture,
  stopSpeechRecognition,
  subscribeAudioLevel,
  subscribeSpeechRecognitionEvent,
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
import { cleanLyricTranscript, recognizeByLyrics } from '@/core/songRecognizer/lyricSearchEngine'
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
  RecognizerTabMode,
} from '@/core/songRecognizer/types'

type UiPhase = 'idle' | 'listening' | 'matching' | 'success' | 'no_match' | 'error'

const WAVE_WEIGHTS = [0.42, 0.72, 0.94, 0.62, 1.0, 0.68, 0.9, 0.65, 0.44]
const TAB_OPTIONS: ReadonlyArray<{ id: RecognizerTabMode; label: string; sub: string }> = [
  { id: 'audio', label: '原声识曲', sub: '外放 / 悬浮内录' },
  { id: 'lyric', label: '唱词识曲', sub: '清唱 / 念歌词' },
]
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
  if (track.engine === 'lyric') {
    const hasWy = Boolean(track.wySongId || track.matchedSources?.includes('wy'))
    const hasTx = Boolean(track.txSongMid || track.matchedSources?.includes('tx'))
    if (hasWy && hasTx) return '网易云 · QQ 歌词双确认'
    if (hasTx) return 'QQ 音乐歌词匹配'
    return '网易云歌词匹配'
  }
  if (track.wySongId && track.shazamKey) return '网易云 · Shazam 双确认'
  return track.engine === 'netease' ? '网易云曲库' : 'Shazam 曲库'
}

export default () => {
  const c = useFlowColors()
  const activeNavId = useNavActiveId()
  const addModalRef = useRef<MusicAddModalType>(null)

  const [tabMode, setTabMode] = useState<RecognizerTabMode>('audio')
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
  const [speechPartial, setSpeechPartial] = useState('')
  const [manualLyricInput, setManualLyricInput] = useState('')
  const floatingState = useFloatingRecognizerState()
  const lastAppliedFloatingTsRef = useRef(0)

  const sessionIdRef = useRef(0)
  const isListeningRef = useRef(false)
  const isSpeechListeningRef = useRef(false)
  const inFlightStageRef = useRef(false)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const speechClockRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const speechStartTsRef = useRef(0)
  const maxPeakRef = useRef(0)
  const playableCacheRef = useRef<Map<string, LX.Music.MusicInfoOnline>>(new Map())
  const manualInputRef = useRef<TextInput>(null)
  const speechPartialRef = useRef('')
  const speechActivityFallbackRef = useRef(false)
  const speechActivityTriedRef = useRef(false)
  const tabModeRef = useRef<RecognizerTabMode>('audio')
  tabModeRef.current = tabMode
  speechPartialRef.current = speechPartial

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
    if (speechClockRef.current) {
      clearInterval(speechClockRef.current)
      speechClockRef.current = null
    }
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
    async (nextPhase?: UiPhase, modeOverride?: RecognizerTabMode) => {
      sessionIdRef.current += 1
      isListeningRef.current = false
      isSpeechListeningRef.current = false
      inFlightStageRef.current = false
      clearScheduledTimers()
      stopPulseAnimation()
      setLevel(0)
      setLowVolumeWarn(false)
      await Promise.all([
        stopAudioCapture().catch(() => {}),
        cancelSpeechRecognition().catch(() => {}),
      ])
      if (nextPhase) {
        const targetMode = modeOverride ?? tabModeRef.current
        setPhase(nextPhase)
        if (nextPhase === 'idle') {
          if (targetMode === 'lyric') {
            setStatusText('点击唱出或念出几句歌词')
            setHintText('支持清唱 / 朗读歌词，免费直连网易云 + QQ 音乐全文歌词库匹配')
          } else {
            setStatusText('点击开始听歌识曲')
            setHintText('靠近音源效果更佳，支持 3~13 秒原生极速渐进识别')
          }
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
      setTabMode('audio')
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

  const runLyricMatch = useCallback(
    async (candidates: string[], expectedSeq?: number) => {
      const seq = expectedSeq ?? ++sessionIdRef.current
      isSpeechListeningRef.current = false
      if (speechClockRef.current) {
        clearInterval(speechClockRef.current)
        speechClockRef.current = null
      }
      stopPulseAnimation()
      setLevel(0)

      const cleanedPrimary = cleanLyricTranscript(candidates[0] || '')
      if (!cleanedPrimary) {
        if (sessionIdRef.current !== seq) return
        setPhase('no_match')
        setStatusText('没有识别到有效歌词')
        setHintText('请清晰唱出或念出 5~10 个字的歌词，或在下方直接输入半句歌词匹配')
        return
      }

      setSpeechPartial(cleanedPrimary)
      setManualLyricInput(cleanedPrimary)
      setErrorMsg('')
      setPhase('matching')
      setStatusText('正在检索双平台歌词库…')
      setHintText(`匹配歌词：「${cleanedPrimary}」`)

      try {
        const res = await recognizeByLyrics(candidates)
        if (sessionIdRef.current !== seq) return

        if (res.tracks.length > 0) {
          setResults(res.tracks)
          setSelectedIdx(0)
          setPhase('success')
          setStatusText('唱词匹配成功')
          const costStr = res.elapsedMs > 0 ? ` · 耗时 ${(res.elapsedMs / 1000).toFixed(1)}s` : ''
          const fallbackNote = res.usedFallbackSearch ? '（综合曲库兜底）' : ''
          setHintText(`共匹配到 ${res.tracks.length} 个候选结果${fallbackNote}${costStr}`)
          void recordRecognitionHistory(res.tracks[0])
        } else if (res.allErrored) {
          setPhase('error')
          setErrorMsg(res.errors[0] || '歌词检索网络请求失败')
          setStatusText('歌词检索连接异常')
          setHintText('请检查网络后重试，或点下方「匹配」再次搜索')
        } else {
          setPhase('no_match')
          setStatusText('未能匹配到对应歌曲')
          setHintText('可能有错别字或词句偏短，可在下方输入框微调几个字后再点匹配')
        }
      } catch (err: any) {
        if (sessionIdRef.current !== seq) return
        setPhase('error')
        setErrorMsg(err?.message || '歌词检索发生异常')
        setStatusText('歌词匹配失败')
        setHintText('请稍后重试')
      }
    },
    [stopPulseAnimation]
  )

  // Subscribe to native Android SpeechRecognizer events for lyric mode
  useEffect(() => {
    const unsub = subscribeSpeechRecognitionEvent((ev) => {
      if (!isSpeechListeningRef.current) return
      const activeSeq = sessionIdRef.current

      if (ev.type === 'ready') {
        setStatusText('请开始唱出或念出歌词…')
        setHintText('说/唱完稍微停顿即可自动搜歌，也可点圆按钮立即匹配')
        return
      }
      if (ev.type === 'beginning') {
        setStatusText('正在识别你的唱词…')
        return
      }
      if (ev.type === 'rms') {
        const nextLevel = Math.max(0, Math.min(1, Number(ev.level) || 0))
        setLevel(nextLevel)
        Animated.timing(levelAnim, {
          toValue: 1 + nextLevel * 0.16,
          duration: 85,
          useNativeDriver: true,
        }).start()
        return
      }
      if (ev.type === 'partial') {
        if (ev.text) {
          setSpeechPartial(ev.text)
          setStatusText('已捕捉到歌词，继续唱或点击完成…')
        }
        return
      }
      if (ev.type === 'end') {
        setStatusText('正在整理唱词结果…')
        return
      }
      if (ev.type === 'result') {
        const candidates =
          Array.isArray(ev.candidates) && ev.candidates.length > 0
            ? ev.candidates
            : ev.text
              ? [ev.text]
              : []
        void runLyricMatch(candidates, activeSeq)
        return
      }
      if (ev.type === 'error') {
        isSpeechListeningRef.current = false
        if (speechClockRef.current) {
          clearInterval(speechClockRef.current)
          speechClockRef.current = null
        }
        stopPulseAnimation()
        setLevel(0)

        // Domestic Android ROM fallback: if background RecognitionService binding fails at runtime
        // (ERROR_CLIENT=5 / ERROR_SERVER=4 / ERROR_INSUFFICIENT_PERMISSIONS=9) and system speech dialog exists,
        // seamlessly fall back to system speech activity once.
        if (
          (ev.code === 5 || ev.code === 4 || ev.code === 9) &&
          speechActivityFallbackRef.current &&
          !speechActivityTriedRef.current
        ) {
          speechActivityTriedRef.current = true
          setPhase('listening')
          setStatusText('正在切换系统语音识词…')
          setHintText('请在弹出的系统语音框中唱出或念出几句歌词')
          void launchSpeechRecognitionActivity('zh-CN')
            .then((res) => {
              if (sessionIdRef.current !== activeSeq) return
              if (res.cancelled || (!res.text && !res.candidates?.length)) {
                setPhase('idle')
                setStatusText('点击唱出或念出几句歌词')
                setHintText('支持清唱 / 朗读歌词，免费直连网易云 + QQ 音乐全文歌词库匹配')
                return
              }
              const candidates =
                res.candidates && res.candidates.length > 0 ? res.candidates : [res.text]
              void runLyricMatch(candidates, activeSeq)
            })
            .catch((err: any) => {
              if (sessionIdRef.current !== activeSeq) return
              setPhase('error')
              setStatusText('未能听清歌词')
              setErrorMsg(err?.message || ev.message || '可直接在下方输入半句歌词搜索')
              setHintText('也可以直接在下方输入或用输入法语音键入半句歌词')
            })
          return
        }

        setPhase('no_match')
        setStatusText('未能听清歌词')
        setErrorMsg(ev.message || '请靠近麦克风清晰唱出或念出几句歌词再试')
        setHintText('也可以直接在下方输入或用输入法语音键入半句歌词')
      }
    })
    return () => {
      unsub()
    }
  }, [levelAnim, runLyricMatch, stopPulseAnimation])

  // Always release microphone when leaving this page or unmounting
  useEffect(() => {
    if (activeNavId !== 'nav_song_recognizer' && (isListeningRef.current || isSpeechListeningRef.current)) {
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
      if (isListeningRef.current || isSpeechListeningRef.current) {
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

  const startLyricVoiceSession = useCallback(async () => {
    Keyboard.dismiss()
    if (playerState.isPlay) {
      void pause()
    }

    await stopSession()
    const seq = ++sessionIdRef.current
    setErrorMsg('')
    setResults([])
    setSelectedIdx(0)
    setSpeechPartial('')
    setElapsedMs(0)

    if (!isSpeechRecognitionSupportedInBinary()) {
      setPhase('error')
      setStatusText('当前安装包暂不支持语音识词')
      setErrorMsg('请更新至最新版本，或先在下方直接输入半句歌词搜索')
      return
    }

    let caps: { available: boolean; activityFallback: boolean } = {
      available: true,
      activityFallback: false,
    }
    try {
      caps = await checkSpeechRecognitionAvailable()
    } catch {
      // Proceed and let startSpeechRecognition handle fallback cleanly
    }
    if (sessionIdRef.current !== seq) return
    speechActivityFallbackRef.current = Boolean(caps.activityFallback)
    speechActivityTriedRef.current = false

    if (!caps.available && caps.activityFallback) {
      setPhase('listening')
      setStatusText('正在唤起系统语音识词…')
      setHintText('请在弹出的系统语音框中唱出或念出几句歌词')
      try {
        const res = await launchSpeechRecognitionActivity('zh-CN')
        if (sessionIdRef.current !== seq) return
        if (res.cancelled || (!res.text && !res.candidates?.length)) {
          setPhase('idle')
          setStatusText('点击唱出或念出几句歌词')
          setHintText('支持清唱 / 朗读歌词，免费直连网易云 + QQ 音乐全文歌词库匹配')
          return
        }
        const candidates =
          res.candidates && res.candidates.length > 0 ? res.candidates : [res.text]
        await runLyricMatch(candidates, seq)
      } catch (err: any) {
        if (sessionIdRef.current !== seq) return
        setPhase('error')
        setStatusText('无法唤起系统语音')
        setErrorMsg(err?.message || '可直接在下方输入半句歌词或用输入法语音搜索')
      }
      return
    }

    if (!caps.available) {
      setPhase('error')
      setStatusText('当前系统未安装语音识别引擎')
      setErrorMsg('手机未启用系统语音服务，你可以直接在下方输入半句歌词，或用键盘自带语音键入搜歌')
      setTimeout(() => {
        manualInputRef.current?.focus()
      }, 150)
      return
    }

    setPhase('listening')
    setStatusText('正在准备麦克风…')
    setHintText('请对着手机清晰唱出或念出 5~10 个字的歌词')
    isSpeechListeningRef.current = true
    speechStartTsRef.current = Date.now()
    speechClockRef.current = setInterval(() => {
      if (isSpeechListeningRef.current) {
        setElapsedMs(Date.now() - speechStartTsRef.current)
      }
    }, 120)
    startPulseAnimation()

    try {
      await startSpeechRecognition('zh-CN')
    } catch (err: any) {
      if (sessionIdRef.current !== seq) return
      isSpeechListeningRef.current = false
      clearScheduledTimers()
      stopPulseAnimation()
      setLevel(0)
      setPhase('error')
      setStatusText('启动语音识词失败')
      setErrorMsg(err?.message || '可直接在下方输入半句歌词搜索')
    }
  }, [clearScheduledTimers, runLyricMatch, startPulseAnimation, stopPulseAnimation, stopSession])

  const handleManualLyricSearch = useCallback(() => {
    Keyboard.dismiss()
    const cleaned = cleanLyricTranscript(manualLyricInput)
    if (!cleaned) {
      toast('请先输入至少 2 个字的歌词片段')
      return
    }
    void stopSession().then(() => {
      void runLyricMatch([cleaned])
    })
  }, [manualLyricInput, runLyricMatch, stopSession])

  const handleSwitchTabMode = useCallback(
    (nextMode: RecognizerTabMode) => {
      if (nextMode === tabMode) return
      Keyboard.dismiss()
      setTabMode(nextMode)
      setErrorMsg('')
      setSpeechPartial('')
      setResults([])
      setSelectedIdx(0)
      void stopSession('idle', nextMode)
    },
    [stopSession, tabMode]
  )

  const handleToggleListen = useCallback(() => {
    if (tabMode === 'lyric') {
      if (phase === 'matching') return
      if (isSpeechListeningRef.current) {
        const activeSeq = sessionIdRef.current
        setStatusText('正在整理唱词并匹配…')
        void stopSpeechRecognition().then((stopped) => {
          if (sessionIdRef.current !== activeSeq || !isSpeechListeningRef.current) return
          if (!stopped) {
            const partial = cleanLyricTranscript(speechPartialRef.current)
            if (partial) {
              void runLyricMatch([partial], activeSeq)
            } else {
              void stopSession('no_match', 'lyric')
              setStatusText('没有识别到有效歌词')
              setHintText('请靠近麦克风清晰唱出或念出几句歌词，或直接在下方输入歌词')
            }
          }
        })
      } else {
        void startLyricVoiceSession()
      }
      return
    }
    if (isListeningRef.current) {
      void stopSession('idle')
    } else {
      void startSession()
    }
  }, [phase, runLyricMatch, startLyricVoiceSession, startSession, stopSession, tabMode])

  const getOrResolvePlayable = useCallback(async (track: RecognizedTrack) => {
    const cacheKey = `${track.id}_${track.wySongId || ''}_${track.txSongMid || ''}`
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
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}
      >
        {/* 顶层识曲模式切换：原声识曲 / 唱词识曲 */}
        <View style={[styles.topTabBar, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          {TAB_OPTIONS.map((opt) => {
            const active = tabMode === opt.id
            return (
              <TouchableOpacity
                key={opt.id}
                activeOpacity={0.85}
                onPress={() => handleSwitchTabMode(opt.id)}
                hitSlop={HIT_SLOP}
                style={[
                  styles.topTabChip,
                  active && { backgroundColor: c.accent },
                ]}
              >
                <Text
                  size={13}
                  color={active ? c.onAccent : c.text}
                  style={{ fontWeight: active ? '700' : '600' }}
                >
                  {opt.label}
                </Text>
                <Text
                  size={10}
                  color={active ? c.onAccent : c.muted}
                  style={{ opacity: active ? 0.88 : 0.85 }}
                >
                  {opt.sub}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>

        {/* 原声识曲子引擎切换胶囊 */}
        {tabMode === 'audio' ? (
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
        ) : null}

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
                disabled={phase === 'matching'}
                accessibilityRole="button"
                accessibilityLabel={
                  tabMode === 'lyric'
                    ? phase === 'listening'
                      ? '完成唱词匹配'
                      : '开始唱词识曲'
                    : phase === 'listening'
                      ? '停止听歌识曲'
                      : '开始听歌识曲'
                }
                onPress={handleToggleListen}
                style={[
                  styles.radarButton,
                  {
                    backgroundColor:
                      phase === 'listening' || phase === 'matching' ? c.accent : c.accentSoft,
                    borderColor: c.accent,
                  },
                ]}
              >
                {phase === 'matching' ? (
                  <ActivityIndicator size="large" color={c.onAccent} />
                ) : (
                  <SvgIcon
                    name="mic-wave"
                    size={42}
                    color={phase === 'listening' ? c.onAccent : c.accent}
                  />
                )}
                <Text
                  size={12}
                  color={phase === 'listening' || phase === 'matching' ? c.onAccent : c.accent}
                  style={{ fontWeight: '700', marginTop: 4 }}
                >
                  {phase === 'matching'
                    ? '匹配中…'
                    : tabMode === 'lyric'
                      ? phase === 'listening'
                        ? '完成匹配'
                        : '点击唱词'
                      : phase === 'listening'
                        ? '点击停止'
                        : '点击识曲'}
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

          {/* 唱词模式实时识别字幕条 */}
          {tabMode === 'lyric' && (speechPartial || phase === 'listening') ? (
            <View
              style={[
                styles.transcriptPill,
                {
                  backgroundColor: c.card,
                  borderColor: phase === 'listening' ? c.accent : c.line,
                },
              ]}
            >
              <Text
                size={13}
                color={speechPartial ? c.text : c.muted}
                style={{ fontWeight: speechPartial ? '600' : '400', textAlign: 'center', lineHeight: 19 }}
                numberOfLines={3}
              >
                {speechPartial ? `“${speechPartial}”` : '正在聆听你唱出的歌词…'}
              </Text>
            </View>
          ) : null}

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

          {tabMode === 'audio' && phase === 'listening' ? (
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
          ) : tabMode === 'lyric' && phase === 'listening' ? (
            <TouchableOpacity
              onPress={() => {
                void stopSession('idle', 'lyric')
              }}
              hitSlop={HIT_SLOP}
              style={[styles.retrySecondaryBtn, { backgroundColor: c.card }]}
            >
              <Text size={12} color={c.muted} style={{ fontWeight: '600' }}>
                取消录音
              </Text>
            </TouchableOpacity>
          ) : phase === 'no_match' || phase === 'error' ? (
            <View style={styles.retryRow}>
              <TouchableOpacity
                onPress={() => {
                  if (tabMode === 'lyric') {
                    void startLyricVoiceSession()
                  } else {
                    void startSession()
                  }
                }}
                style={[styles.retryBtn, { backgroundColor: c.accent }]}
              >
                <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                  再试一次
                </Text>
              </TouchableOpacity>
              {tabMode === 'audio' && phase === 'no_match' ? (
                <TouchableOpacity
                  onPress={() => handleSwitchTabMode('lyric')}
                  style={[styles.retrySecondaryBtn, { backgroundColor: c.accentSoft }]}
                >
                  <Text size={13} color={c.accent} style={{ fontWeight: '700' }}>
                    改用唱词识曲
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* 识别结果高亮卡片（紧贴舞台卡下方，识别成功第一时间展示） */}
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
                          {item.artist && item.artist !== '未知歌手'
                            ? ` · ${item.artist}`
                            : item.album
                              ? ` · ${item.album}`
                              : ''}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </ScrollView>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 唱词模式：识别微调 / 手动输入半句歌词匹配卡片 */}
        {tabMode === 'lyric' ? (
          <View style={[styles.manualLyricCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            <Text size={12} color={c.muted} style={{ fontWeight: '600' }}>
              歌词微调 / 文字搜歌（可修改错字，或用键盘语音键入）
            </Text>
            <View style={styles.manualLyricRow}>
              <View style={[styles.manualInputWrap, { backgroundColor: c.card, borderColor: c.line }]}>
                <TextInput
                  ref={manualInputRef}
                  value={manualLyricInput}
                  onChangeText={setManualLyricInput}
                  placeholder="输入或修正半句歌词，如：当困难来临的时候"
                  placeholderTextColor={c.muted}
                  returnKeyType="search"
                  onSubmitEditing={handleManualLyricSearch}
                  style={[styles.manualInput, { color: c.text }]}
                />
                {manualLyricInput.length > 0 ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="清空歌词输入"
                    onPress={() => setManualLyricInput('')}
                    hitSlop={HIT_SLOP}
                    style={styles.manualClearBtn}
                  >
                    <Icon name="close" size={12} color={c.muted} />
                  </TouchableOpacity>
                ) : null}
              </View>
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={phase === 'matching'}
                onPress={handleManualLyricSearch}
                style={[
                  styles.manualSearchBtn,
                  { backgroundColor: c.accent, opacity: phase === 'matching' ? 0.6 : 1 },
                ]}
              >
                <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                  匹配
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* 刷短视频专用：手机内录悬浮球识曲卡片（原声模式显示） */}
        {tabMode === 'audio' ? (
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
  topTabBar: {
    flexDirection: 'row',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 6,
  },
  topTabChip: {
    flex: 1,
    minHeight: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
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
  retryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  retryBtn: {
    minHeight: 42,
    paddingHorizontal: 24,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retrySecondaryBtn: {
    minHeight: 42,
    paddingHorizontal: 18,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transcriptPill: {
    alignSelf: 'stretch',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginHorizontal: 4,
  },
  manualLyricCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  manualLyricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  manualInputWrap: {
    flex: 1,
    minHeight: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 6,
  },
  manualInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 8,
  },
  manualClearBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualSearchBtn: {
    minHeight: 42,
    paddingHorizontal: 18,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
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
