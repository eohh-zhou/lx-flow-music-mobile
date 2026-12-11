import { useEffect, useState } from 'react'
import { setNavActiveId } from '@/core/common'
import { decodePcm16LeBase64 } from './fft'
import { RECOGNITION_STAGE_MS, recognizePcmDualEngine } from './service'
import { recordRecognitionHistory } from './history'
import type { RecognitionEngineMode, RecognizedTrack } from './types'
import {
  type AudioCaptureSource,
  type InternalCaptureCapabilities,
  bringAppToFront,
  captureAudioSnapshot,
  checkOverlayPermission,
  getInternalCaptureCapabilities,
  getLastNativeResult,
  isNativeRecognizerEngineSupported,
  openOverlayPermissionSettings,
  requestInternalCapturePermission,
  setNativeFloatingEngineMode,
  showFloatingOverlay,
  startAudioCapture,
  startMicOnlyFloatingSession,
  startNativeFloatingRecognition,
  stopAudioCapture,
  stopInternalCaptureSession,
  stopNativeFloatingRecognition,
  subscribeAudioLevel,
  subscribeFloatingState,
  subscribeNativeResult,
  subscribeOverlayAction,
  subscribeProjectionState,
  updateFloatingOverlayState,
} from '@/utils/nativeModules/audioRecognizer'

export interface FloatingRecognizerSnapshot {
  supported: boolean
  hasOverlayPermission: boolean
  projectionActive: boolean
  serviceActive: boolean
  micOnlyMode: boolean
  overlayVisible: boolean
  isListening: boolean
  captureSource: AudioCaptureSource
  engineMode: RecognitionEngineMode
  statusMessage: string
  lastTracks: RecognizedTrack[]
  lastRecognizedAt: number
  lastCaptureSource: AudioCaptureSource
  lastElapsedMs: number
}

const DEFAULT_SNAPSHOT: FloatingRecognizerSnapshot = {
  supported: true,
  hasOverlayPermission: false,
  projectionActive: false,
  serviceActive: false,
  micOnlyMode: false,
  overlayVisible: false,
  isListening: false,
  captureSource: 'internal',
  engineMode: 'dual',
  statusMessage: '',
  lastTracks: [],
  lastRecognizedAt: 0,
  lastCaptureSource: 'internal',
  lastElapsedMs: 0,
}

export const INTERNAL_SILENCE_PEAK_THRESHOLD = 0.0012

export const buildInternalNoMatchReason = (maxPeak: number): { title: string; subtitle: string } => {
  if (maxPeak < INTERNAL_SILENCE_PEAK_THRESHOLD) {
    return {
      title: '未检测到内录声音',
      subtitle: '请确认视频在播放，部分应用可能禁止内录',
    }
  }
  return {
    title: '未能识别出这首歌',
    subtitle: '等副歌段落再点悬浮球试一次',
  }
}

let state: FloatingRecognizerSnapshot = { ...DEFAULT_SNAPSHOT }
const listeners = new Set<(snap: FloatingRecognizerSnapshot) => void>()

let initialized = false
let sessionSeq = 0
let timers: Array<ReturnType<typeof setTimeout>> = []
let autoDismissTimer: ReturnType<typeof setTimeout> | null = null
let activePeak = 0
let lastLevelUpdateMs = 0
let inStageMatching = false
let lastRecordedNativeTs = 0

const emit = () => {
  const snap: FloatingRecognizerSnapshot = {
    ...state,
    lastTracks: [...state.lastTracks],
  }
  listeners.forEach((fn) => fn(snap))
}

const patchState = (patch: Partial<FloatingRecognizerSnapshot>) => {
  state = { ...state, ...patch }
  emit()
}

const clearTimers = () => {
  for (const t of timers) clearTimeout(t)
  timers = []
  if (autoDismissTimer) {
    clearTimeout(autoDismissTimer)
    autoDismissTimer = null
  }
}

const applyNativeRecognitionResult = (payload: {
  tracks?: RecognizedTrack[]
  recognizedAt?: number
  captureSource?: AudioCaptureSource
  elapsedMs?: number
}) => {
  const tracks = Array.isArray(payload?.tracks) ? payload.tracks : []
  const recognizedAt = Number(payload?.recognizedAt) || 0
  if (!tracks.length || !recognizedAt || recognizedAt <= lastRecordedNativeTs) return

  lastRecordedNativeTs = recognizedAt
  const top = tracks[0]
  const captureSource: AudioCaptureSource = payload.captureSource === 'mic' ? 'mic' : 'internal'
  void recordRecognitionHistory(top)
  patchState({
    isListening: false,
    lastTracks: tracks,
    lastRecognizedAt: recognizedAt,
    lastCaptureSource: captureSource,
    lastElapsedMs: Number(payload.elapsedMs) || 0,
    statusMessage: `已识别：${top.title} - ${top.artist}`,
  })
}

export const getFloatingRecognizerSnapshot = (): FloatingRecognizerSnapshot => ({
  ...state,
  lastTracks: [...state.lastTracks],
})

export const setFloatingEngineMode = (mode: RecognitionEngineMode) => {
  setNativeFloatingEngineMode(mode)
  if (state.engineMode === mode) return
  patchState({ engineMode: mode })
}

export const refreshFloatingCapabilities = async (): Promise<FloatingRecognizerSnapshot> => {
  const caps: InternalCaptureCapabilities = await getInternalCaptureCapabilities().catch(() => ({
    supported: false,
    hasOverlayPermission: false,
    isProjectionActive: false,
    isServiceActive: false,
    isMicOnlyMode: false,
    isOverlayVisible: false,
    isFloatingListening: false,
    nativeEngineSupported: false,
    sdkInt: 0,
  }))
  patchState({
    supported: caps.supported,
    hasOverlayPermission: caps.hasOverlayPermission,
    projectionActive: caps.isProjectionActive,
    serviceActive: Boolean(caps.isServiceActive ?? caps.isProjectionActive),
    micOnlyMode: Boolean(caps.isMicOnlyMode),
    overlayVisible: caps.isOverlayVisible,
    isListening: Boolean(caps.isFloatingListening ?? state.isListening),
    captureSource: caps.activeCaptureSource === 'mic' ? 'mic' : 'internal',
    statusMessage: caps.statusMessage ?? state.statusMessage,
  })

  if (isNativeRecognizerEngineSupported()) {
    const latest = await getLastNativeResult().catch(() => null)
    if (latest) {
      applyNativeRecognitionResult(latest)
    }
  }

  return getFloatingRecognizerSnapshot()
}

export const stopFloatingListening = async (collapseToOrb = true) => {
  if (isNativeRecognizerEngineSupported()) {
    await stopNativeFloatingRecognition().catch(() => {})
    patchState({ isListening: false })
    if (collapseToOrb && state.overlayVisible) {
      await updateFloatingOverlayState('idle', '', '').catch(() => {})
    }
    return
  }

  sessionSeq += 1
  inStageMatching = false
  clearTimers()
  if (state.isListening) {
    patchState({ isListening: false })
    await stopAudioCapture().catch(() => {})
  }
  if (collapseToOrb && state.overlayVisible) {
    await updateFloatingOverlayState('idle', '', '').catch(() => {})
  }
}

export const startFloatingRecognition = async () => {
  // Primary path: delegate the entire background capture + fingerprinting + matching lifecycle
  // to Android native threads so it NEVER freezes when the app is in the background.
  if (isNativeRecognizerEngineSupported()) {
    setNativeFloatingEngineMode(state.engineMode)
    await startNativeFloatingRecognition()
    return
  }

  // Legacy JS fallback for older APK binaries without native fingerprinting
  if (!state.projectionActive) {
    patchState({ statusMessage: '内录授权未激活，请回到应用重新开启悬浮内录' })
    await updateFloatingOverlayState('message', '内录授权已失效', '请返回应用重新开启').catch(() => {})
    return
  }

  await stopFloatingListening(false)
  const seq = ++sessionSeq
  activePeak = 0
  lastLevelUpdateMs = 0
  inStageMatching = false
  patchState({ isListening: true, statusMessage: '正在内录识曲…' })
  await updateFloatingOverlayState('listening', '正在内录识曲…', '监听手机内部播放音频中').catch(() => {})

  try {
    await startAudioCapture('internal')
  } catch (err: any) {
    if (sessionSeq !== seq) return
    patchState({
      isListening: false,
      statusMessage: err?.message || '无法启动内录采集',
    })
    await updateFloatingOverlayState(
      'message',
      '启动内录失败',
      err?.message || '请返回应用重新开启'
    ).catch(() => {})
    schedulePillCollapse(seq, 4500)
    return
  }

  if (sessionSeq !== seq) {
    await stopAudioCapture().catch(() => {})
    return
  }

  const mode = state.engineMode
  const runStage = async (idx: number) => {
    if (sessionSeq !== seq || !state.isListening) return
    const isFinal = idx === RECOGNITION_STAGE_MS.length - 1
    inStageMatching = true
    await updateFloatingOverlayState(
      'listening',
      isFinal ? '深度匹配曲库中…' : `正在识别 (${idx + 1}/${RECOGNITION_STAGE_MS.length})…`,
      mode === 'dual' ? '网易云 + Shazam 双引擎内录' : mode === 'netease' ? '网易云引擎内录' : 'Shazam 引擎内录'
    ).catch(() => {})

    await new Promise<void>((r) => setTimeout(r, 25))
    if (sessionSeq !== seq || !state.isListening) return

    try {
      const snapshot = await captureAudioSnapshot(15000)
      if (sessionSeq !== seq || !state.isListening) return
      const samples = decodePcm16LeBase64(snapshot.pcmBase64)

      if (samples.length < 16000 * 2) {
        if (isFinal) {
          await stopFloatingListening(false)
          await updateFloatingOverlayState('message', '采集音频过短', '点此重试内录识曲').catch(() => {})
          schedulePillCollapse(seq, 4500)
        }
        return
      }

      const { tracks, attempts } = await recognizePcmDualEngine(samples, mode)
      if (sessionSeq !== seq || !state.isListening) return

      if (tracks.length > 0) {
        const top = tracks[0]
        await stopFloatingListening(false)
        void recordRecognitionHistory(top)
        patchState({
          lastTracks: tracks,
          lastRecognizedAt: Date.now(),
          lastCaptureSource: 'internal',
          statusMessage: `已识别：${top.title} - ${top.artist}`,
        })
        await updateFloatingOverlayState(
          'result',
          top.title,
          `${top.artist} · 点此打开播放`
        ).catch(() => {})
        return
      }

      if (isFinal) {
        await stopFloatingListening(false)
        const allErrored = attempts.length > 0 && attempts.every((a) => Boolean(a.error))
        if (allErrored) {
          patchState({ statusMessage: '识曲网络异常，请稍后重试' })
          await updateFloatingOverlayState('message', '识曲连接异常', '检查网络后点此重试').catch(() => {})
        } else {
          const reason = buildInternalNoMatchReason(activePeak)
          patchState({ statusMessage: `${reason.title}：${reason.subtitle}` })
          await updateFloatingOverlayState('message', reason.title, reason.subtitle).catch(() => {})
        }
        schedulePillCollapse(seq, 5000)
      } else {
        inStageMatching = false
      }
    } catch (err: any) {
      if (sessionSeq !== seq || !state.isListening) return
      if (isFinal) {
        await stopFloatingListening(false)
        await updateFloatingOverlayState('message', '识别中断', err?.message || '点此重试').catch(() => {})
        schedulePillCollapse(seq, 4500)
      } else {
        inStageMatching = false
      }
    }
  }

  RECOGNITION_STAGE_MS.forEach((delayMs, idx) => {
    const timer = setTimeout(() => {
      void runStage(idx)
    }, delayMs)
    timers.push(timer)
  })
}

const schedulePillCollapse = (seq: number, delayMs: number) => {
  if (autoDismissTimer) clearTimeout(autoDismissTimer)
  autoDismissTimer = setTimeout(() => {
    if (sessionSeq !== seq || state.isListening) return
    if (state.overlayVisible) {
      void updateFloatingOverlayState('idle', '', '').catch(() => {})
    }
  }, delayMs)
}

export const enableFloatingInternalRecognizer = async (): Promise<
  'started' | 'needs_overlay_permission' | 'cancelled'
> => {
  const hasOverlay = await checkOverlayPermission()
  if (!hasOverlay) {
    patchState({ hasOverlayPermission: false })
    await openOverlayPermissionSettings()
    return 'needs_overlay_permission'
  }

  patchState({ hasOverlayPermission: true })
  const res = await requestInternalCapturePermission()
  if (!res.granted || !res.active) {
    return 'cancelled'
  }

  setNativeFloatingEngineMode(state.engineMode)
  await showFloatingOverlay()
  patchState({
    projectionActive: true,
    serviceActive: true,
    micOnlyMode: false,
    overlayVisible: true,
    captureSource: 'internal',
    statusMessage: '悬浮内录识曲球已开启，切到抖音 / B 站等 App 点悬浮球即可后台识别',
  })
  return 'started'
}

export const enableFloatingMicRecognizer = async (): Promise<
  'started' | 'needs_overlay_permission'
> => {
  const hasOverlay = await checkOverlayPermission()
  if (!hasOverlay) {
    patchState({ hasOverlayPermission: false })
    await openOverlayPermissionSettings()
    return 'needs_overlay_permission'
  }

  patchState({ hasOverlayPermission: true })
  await startMicOnlyFloatingSession()
  setNativeFloatingEngineMode(state.engineMode)
  await showFloatingOverlay()
  patchState({
    projectionActive: false,
    serviceActive: true,
    micOnlyMode: true,
    overlayVisible: true,
    captureSource: 'mic',
    statusMessage: '悬浮外放识曲球已开启，无需录屏授权，随时点悬浮球即可识曲',
  })
  return 'started'
}

export const disableFloatingInternalRecognizer = async () => {
  sessionSeq += 1
  clearTimers()
  await stopInternalCaptureSession().catch(() => {})
  patchState({
    isListening: false,
    projectionActive: false,
    serviceActive: false,
    micOnlyMode: false,
    overlayVisible: false,
    statusMessage: '',
  })
}

export const initFloatingRecognizerController = () => {
  if (initialized) return
  initialized = true

  setNativeFloatingEngineMode(state.engineMode)
  void refreshFloatingCapabilities()

  // Native background recognition result event
  subscribeNativeResult((ev) => {
    applyNativeRecognitionResult(ev)
  })

  // Native background floating state updates (including automatic internal -> mic hot-switch)
  subscribeFloatingState((ev) => {
    patchState({
      isListening: Boolean(ev.isListening),
      captureSource: ev.captureSource === 'mic' ? 'mic' : 'internal',
      statusMessage: ev.statusMessage ?? '',
      overlayVisible: Boolean(ev.overlayVisible),
      projectionActive: Boolean(ev.projectionActive),
      serviceActive: Boolean(ev.serviceActive),
      micOnlyMode: Boolean(ev.micOnlyMode),
    })
  })

  // Legacy JS level updates (only used on older APKs without native engine)
  subscribeAudioLevel((ev) => {
    if (isNativeRecognizerEngineSupported()) return
    if (!state.isListening || ev.source !== 'internal') return
    const peak = Math.max(0, Math.min(1, Number(ev.peak) || 0))
    if (peak > activePeak) activePeak = peak
    if (inStageMatching) return

    const now = Date.now()
    if (now - lastLevelUpdateMs >= 800) {
      lastLevelUpdateMs = now
      const sec = Math.max(1, Math.round((Number(ev.elapsedMs) || 0) / 1000))
      const silenceHint =
        ev.elapsedMs > 2800 && activePeak < INTERNAL_SILENCE_PEAK_THRESHOLD
          ? '暂未检测到声音，请确认视频未静音'
          : '正在捕获手机内部播放音频…'
      void updateFloatingOverlayState('listening', `内录识曲中 ${sec}s`, silenceHint).catch(() => {})
    }
  })

  subscribeOverlayAction(({ action }) => {
    const nativeHandled = isNativeRecognizerEngineSupported()
    if (action === 'start') {
      if (!nativeHandled) void startFloatingRecognition()
    } else if (action === 'stop') {
      if (!nativeHandled) void stopFloatingListening(true)
    } else if (action === 'dismissPill') {
      if (!nativeHandled) void updateFloatingOverlayState('idle', '', '').catch(() => {})
    } else if (action === 'close') {
      if (nativeHandled) {
        patchState({
          isListening: false,
          projectionActive: false,
          serviceActive: false,
          micOnlyMode: false,
          overlayVisible: false,
          statusMessage: '',
        })
      } else {
        void disableFloatingInternalRecognizer()
      }
    } else if (action === 'openResult') {
      if (!nativeHandled) {
        void updateFloatingOverlayState('idle', '', '').catch(() => {})
        void bringAppToFront().catch(() => {})
      }
      setNavActiveId('nav_song_recognizer')
      if (nativeHandled) {
        void getLastNativeResult()
          .then((latest) => {
            if (latest) applyNativeRecognitionResult(latest)
          })
          .catch(() => {})
      }
    }
  })

  subscribeProjectionState(({ active, reason }) => {
    if (!active && reason !== 'ready') {
      sessionSeq += 1
      clearTimers()
      patchState({
        isListening: false,
        projectionActive: false,
        serviceActive: false,
        micOnlyMode: false,
        overlayVisible: false,
        statusMessage: reason === 'projection_revoked' ? '系统已停止内录授权' : '',
      })
    } else if (active) {
      patchState({ projectionActive: true, serviceActive: true })
    }
  })
}

export const useFloatingRecognizerState = (): FloatingRecognizerSnapshot => {
  const [snap, setSnap] = useState<FloatingRecognizerSnapshot>(() => getFloatingRecognizerSnapshot())

  useEffect(() => {
    listeners.add(setSnap)
    void refreshFloatingCapabilities()
    return () => {
      listeners.delete(setSnap)
    }
  }, [])

  return snap
}
