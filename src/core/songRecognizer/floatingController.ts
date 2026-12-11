import { useEffect, useState } from 'react'
import { setNavActiveId } from '@/core/common'
import { decodePcm16LeBase64 } from './fft'
import { RECOGNITION_STAGE_MS, recognizePcmDualEngine } from './service'
import { recordRecognitionHistory } from './history'
import type { RecognitionEngineMode, RecognizedTrack } from './types'
import {
  bringAppToFront,
  captureAudioSnapshot,
  checkOverlayPermission,
  getInternalCaptureCapabilities,
  openOverlayPermissionSettings,
  requestInternalCapturePermission,
  showFloatingOverlay,
  startAudioCapture,
  stopAudioCapture,
  stopInternalCaptureSession,
  subscribeAudioLevel,
  subscribeOverlayAction,
  subscribeProjectionState,
  updateFloatingOverlayState,
} from '@/utils/nativeModules/audioRecognizer'

export interface FloatingRecognizerSnapshot {
  supported: boolean
  hasOverlayPermission: boolean
  projectionActive: boolean
  overlayVisible: boolean
  isListening: boolean
  engineMode: RecognitionEngineMode
  statusMessage: string
  lastTracks: RecognizedTrack[]
  lastRecognizedAt: number
}

const DEFAULT_SNAPSHOT: FloatingRecognizerSnapshot = {
  supported: true,
  hasOverlayPermission: false,
  projectionActive: false,
  overlayVisible: false,
  isListening: false,
  engineMode: 'dual',
  statusMessage: '',
  lastTracks: [],
  lastRecognizedAt: 0,
}

export const INTERNAL_SILENCE_PEAK_THRESHOLD = 0.002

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

export const getFloatingRecognizerSnapshot = (): FloatingRecognizerSnapshot => ({
  ...state,
  lastTracks: [...state.lastTracks],
})

export const setFloatingEngineMode = (mode: RecognitionEngineMode) => {
  if (state.engineMode === mode) return
  patchState({ engineMode: mode })
}

export const refreshFloatingCapabilities = async (): Promise<FloatingRecognizerSnapshot> => {
  const caps = await getInternalCaptureCapabilities().catch(() => ({
    supported: false,
    hasOverlayPermission: false,
    isProjectionActive: false,
    isOverlayVisible: false,
    sdkInt: 0,
  }))
  patchState({
    supported: caps.supported,
    hasOverlayPermission: caps.hasOverlayPermission,
    projectionActive: caps.isProjectionActive,
    overlayVisible: caps.isOverlayVisible,
  })
  return getFloatingRecognizerSnapshot()
}

export const stopFloatingListening = async (collapseToOrb = true) => {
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

  await showFloatingOverlay()
  patchState({
    projectionActive: true,
    overlayVisible: true,
    statusMessage: '悬浮识曲球已开启，切到短视频 App 点悬浮球即可识曲',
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
    overlayVisible: false,
    statusMessage: '',
  })
}

export const initFloatingRecognizerController = () => {
  if (initialized) return
  initialized = true

  void refreshFloatingCapabilities()

  subscribeAudioLevel((ev) => {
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
    if (action === 'start') {
      void startFloatingRecognition()
    } else if (action === 'stop') {
      void stopFloatingListening(true)
    } else if (action === 'dismissPill') {
      void updateFloatingOverlayState('idle', '', '').catch(() => {})
    } else if (action === 'close') {
      void disableFloatingInternalRecognizer()
    } else if (action === 'openResult') {
      void updateFloatingOverlayState('idle', '', '').catch(() => {})
      void bringAppToFront().catch(() => {})
      setNavActiveId('nav_song_recognizer')
    }
  })

  subscribeProjectionState(({ active, reason }) => {
    if (!active) {
      sessionSeq += 1
      clearTimers()
      patchState({
        isListening: false,
        projectionActive: false,
        overlayVisible: false,
        statusMessage: reason === 'projection_revoked' ? '系统已停止内录授权' : '',
      })
    } else {
      patchState({ projectionActive: true })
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
