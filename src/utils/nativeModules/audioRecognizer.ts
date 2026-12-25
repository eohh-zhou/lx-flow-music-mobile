import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native'
import type { RecognitionEngineMode, RecognizedTrack } from '@/core/songRecognizer/types'

export type AudioCaptureSource = 'mic' | 'internal'

export interface AudioLevelEvent {
  level: number
  peak: number
  elapsedMs: number
  sampleCount: number
  source?: AudioCaptureSource
}

export interface AudioSnapshot {
  pcmBase64: string
  sampleRate: number
  durationMs: number
  sampleCount: number
}

export interface InternalCaptureCapabilities {
  supported: boolean
  hasOverlayPermission: boolean
  isProjectionActive: boolean
  isServiceActive?: boolean
  isMicOnlyMode?: boolean
  isOverlayVisible: boolean
  isFloatingListening?: boolean
  nativeEngineSupported?: boolean
  activeCaptureSource?: AudioCaptureSource
  statusMessage?: string
  sdkInt: number
}

export interface NativeRecognitionResult {
  tracks: RecognizedTrack[]
  allErrored: boolean
  errorSummary: string
  neteasePeaks: number
  shazamPeaks: number
  elapsedMs: number
  sampleDurationMs: number
  captureSource: AudioCaptureSource
  tooShort?: boolean
}

export interface NativeResultEvent {
  tracks: RecognizedTrack[]
  recognizedAt: number
  captureSource: AudioCaptureSource
  elapsedMs: number
}

export interface NativeFloatingStateEvent {
  isListening: boolean
  captureSource: AudioCaptureSource
  statusMessage: string
  overlayVisible: boolean
  projectionActive: boolean
  serviceActive: boolean
  micOnlyMode: boolean
}

export type OverlayActionType = 'start' | 'stop' | 'close' | 'dismissPill' | 'openResult'
export type FloatingOverlayState = 'idle' | 'listening' | 'result' | 'message'

export interface SpeechRecognitionCapabilities {
  available: boolean
  activityFallback: boolean
  serviceCount: number
  hasPermission: boolean
}

export type SpeechRecognitionEventType =
  | 'ready'
  | 'beginning'
  | 'rms'
  | 'partial'
  | 'result'
  | 'end'
  | 'error'

export interface SpeechRecognitionEvent {
  type: SpeechRecognitionEventType
  text: string
  candidates: string[]
  level: number
  code: number
  message: string
}

export interface SpeechActivityResult {
  cancelled: boolean
  text: string
  candidates: string[]
}

interface NativeAudioRecognizerModule {
  startRecording: () => Promise<{ sampleRate: number; recording: boolean; source?: string }>
  startInternalRecording?: () => Promise<{ sampleRate: number; recording: boolean; source?: string }>
  getSnapshot: (maxDurationMs: number) => Promise<AudioSnapshot>
  stopRecording: () => Promise<{ sampleRate: number; sampleCount: number; durationMs: number }>
  recognizeCurrentBuffer?: (
    mode: RecognitionEngineMode,
    maxDurationMs: number
  ) => Promise<NativeRecognitionResult>
  setFloatingEngineMode?: (mode: RecognitionEngineMode) => void
  startNativeFloatingRecognition?: () => Promise<boolean>
  stopNativeFloatingRecognition?: () => Promise<boolean>
  startMicOnlyFloatingSession?: () => Promise<{
    granted: boolean
    active: boolean
    serviceActive?: boolean
    micOnly?: boolean
  }>
  getLastNativeResult?: () => Promise<NativeResultEvent>
  getInternalCaptureCapabilities?: () => Promise<InternalCaptureCapabilities>
  checkOverlayPermission?: () => Promise<boolean>
  openOverlayPermissionSettings?: () => Promise<boolean>
  requestInternalCapturePermission?: () => Promise<{
    granted: boolean
    active: boolean
    serviceActive?: boolean
    micOnly?: boolean
  }>
  showFloatingOverlay?: () => Promise<boolean>
  hideFloatingOverlay?: () => Promise<boolean>
  updateFloatingOverlayState?: (
    state: FloatingOverlayState,
    title: string,
    subtitle: string
  ) => Promise<boolean>
  stopInternalCaptureSession?: () => Promise<boolean>
  bringAppToFront?: () => Promise<boolean>
  checkSpeechRecognitionAvailable?: () => Promise<SpeechRecognitionCapabilities>
  startSpeechRecognition?: (locale: string) => Promise<{ listening: boolean; locale: string }>
  stopSpeechRecognition?: () => Promise<boolean>
  cancelSpeechRecognition?: () => Promise<boolean>
  launchSpeechRecognitionActivity?: (locale: string) => Promise<SpeechActivityResult>
  addListener?: (eventName: string) => void
  removeListeners?: (count: number) => void
}

const nativeModule = NativeModules.AudioRecognizerModule as NativeAudioRecognizerModule | undefined
const emitter = nativeModule ? new NativeEventEmitter(nativeModule as any) : null

export const isAudioRecognizerAvailable = (): boolean => Boolean(nativeModule)

export const isNativeRecognizerEngineSupported = (): boolean =>
  Boolean(nativeModule && typeof nativeModule.recognizeCurrentBuffer === 'function')

export const isInternalAudioCaptureSupportedInBinary = (): boolean =>
  Boolean(
    nativeModule &&
      typeof nativeModule.requestInternalCapturePermission === 'function' &&
      typeof nativeModule.startInternalRecording === 'function'
  )

export const isSpeechRecognitionSupportedInBinary = (): boolean =>
  Boolean(nativeModule && typeof nativeModule.startSpeechRecognition === 'function')

export const requestMicrophonePermission = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') return true
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
  if (already) return true
  const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: '需要录音权限',
    message: '「听歌识曲」需要录音权限以采集旋律进行识别（包括手机内录识曲）。',
    buttonPositive: '允许',
    buttonNegative: '暂不',
  })
  return status === PermissionsAndroid.RESULTS.GRANTED
}

export const getInternalCaptureCapabilities = async (): Promise<InternalCaptureCapabilities> => {
  if (!isInternalAudioCaptureSupportedInBinary() || !nativeModule?.getInternalCaptureCapabilities) {
    return {
      supported: false,
      hasOverlayPermission: false,
      isProjectionActive: false,
      isServiceActive: false,
      isMicOnlyMode: false,
      isOverlayVisible: false,
      isFloatingListening: false,
      nativeEngineSupported: false,
      sdkInt: typeof Platform.Version === 'number' ? Platform.Version : 0,
    }
  }
  return nativeModule.getInternalCaptureCapabilities()
}

export const checkOverlayPermission = async (): Promise<boolean> => {
  if (!nativeModule?.checkOverlayPermission) return false
  return nativeModule.checkOverlayPermission()
}

export const openOverlayPermissionSettings = async (): Promise<boolean> => {
  if (!nativeModule?.openOverlayPermissionSettings) {
    throw new Error('当前安装包不支持悬浮窗权限跳转，请更新至最新版本')
  }
  return nativeModule.openOverlayPermissionSettings()
}

export const requestPostNotificationPermissionIfNeeded = async (): Promise<void> => {
  if (Platform.OS !== 'android') return
  if (typeof Platform.Version !== 'number' || Platform.Version < 33) return
  try {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
    if (!perm) return
    const already = await PermissionsAndroid.check(perm)
    if (already) return
    await PermissionsAndroid.request(perm, {
      title: '通知权限说明',
      message: '允许通知可在通知栏快捷关闭悬浮内录识曲服务（拒绝也不影响识曲使用）。',
      buttonPositive: '允许',
      buttonNegative: '暂不',
    })
  } catch {
    // Non-fatal: foreground service can still run even if user declines notification visibility
  }
}

export const requestInternalCapturePermission = async (): Promise<{
  granted: boolean
  active: boolean
  serviceActive?: boolean
}> => {
  if (!isInternalAudioCaptureSupportedInBinary() || !nativeModule?.requestInternalCapturePermission) {
    throw new Error('当前安装包尚未包含手机内录模块，请重新编译或升级至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得录音权限，请在系统设置中开启录音权限后重试')
  }
  await requestPostNotificationPermissionIfNeeded()
  return nativeModule.requestInternalCapturePermission()
}

export const startMicOnlyFloatingSession = async (): Promise<{
  granted: boolean
  active: boolean
  serviceActive?: boolean
  micOnly?: boolean
}> => {
  if (!nativeModule?.startMicOnlyFloatingSession) {
    throw new Error('当前安装包不支持外放悬浮识曲，请更新至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得麦克风录音权限，请在系统设置中允许录音后重试')
  }
  await requestPostNotificationPermissionIfNeeded()
  return nativeModule.startMicOnlyFloatingSession()
}

export const startAudioCapture = async (
  source: AudioCaptureSource = 'mic'
): Promise<{ sampleRate: number; recording: boolean; source?: string }> => {
  if (!nativeModule) {
    throw new Error('当前安装包未包含原生听歌识曲模块，请升级至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得录音权限，请在系统设置中开启录音权限后重试')
  }
  if (source === 'internal') {
    if (!nativeModule.startInternalRecording) {
      throw new Error('当前安装包未包含手机内录模块，请更新至最新版本')
    }
    return nativeModule.startInternalRecording()
  }
  return nativeModule.startRecording()
}

export const recognizeCurrentBufferNative = async (
  mode: RecognitionEngineMode = 'dual',
  maxDurationMs = 15000
): Promise<NativeRecognitionResult> => {
  if (!nativeModule?.recognizeCurrentBuffer) {
    throw new Error('当前安装包未包含原生极速识曲引擎')
  }
  return nativeModule.recognizeCurrentBuffer(mode, maxDurationMs)
}

export const setNativeFloatingEngineMode = (mode: RecognitionEngineMode): void => {
  nativeModule?.setFloatingEngineMode?.(mode)
}

export const startNativeFloatingRecognition = async (): Promise<boolean> => {
  if (!nativeModule?.startNativeFloatingRecognition) {
    throw new Error('当前安装包不支持原生后台悬浮识曲')
  }
  return nativeModule.startNativeFloatingRecognition()
}

export const stopNativeFloatingRecognition = async (): Promise<boolean> => {
  if (!nativeModule?.stopNativeFloatingRecognition) return false
  return nativeModule.stopNativeFloatingRecognition()
}

export const getLastNativeResult = async (): Promise<NativeResultEvent | null> => {
  if (!nativeModule?.getLastNativeResult) return null
  return nativeModule.getLastNativeResult()
}

export const showFloatingOverlay = async (): Promise<boolean> => {
  if (!nativeModule?.showFloatingOverlay) {
    throw new Error('当前安装包不支持悬浮识曲球，请更新至最新版本')
  }
  return nativeModule.showFloatingOverlay()
}

export const hideFloatingOverlay = async (): Promise<boolean> => {
  if (!nativeModule?.hideFloatingOverlay) return false
  return nativeModule.hideFloatingOverlay()
}

export const updateFloatingOverlayState = async (
  state: FloatingOverlayState,
  title = '',
  subtitle = ''
): Promise<boolean> => {
  if (!nativeModule?.updateFloatingOverlayState) return false
  return nativeModule.updateFloatingOverlayState(state, title, subtitle)
}

export const stopInternalCaptureSession = async (): Promise<boolean> => {
  if (!nativeModule?.stopInternalCaptureSession) return false
  return nativeModule.stopInternalCaptureSession()
}

export const bringAppToFront = async (): Promise<boolean> => {
  if (!nativeModule?.bringAppToFront) return false
  return nativeModule.bringAppToFront()
}

export const captureAudioSnapshot = async (maxDurationMs = 15000): Promise<AudioSnapshot> => {
  if (!nativeModule) {
    throw new Error('当前安装包未包含原生听歌识曲模块')
  }
  return nativeModule.getSnapshot(maxDurationMs)
}

export const stopAudioCapture = async (): Promise<{
  sampleRate: number
  sampleCount: number
  durationMs: number
}> => {
  if (!nativeModule) {
    return { sampleRate: 16000, sampleCount: 0, durationMs: 0 }
  }
  return nativeModule.stopRecording()
}

export const subscribeAudioLevel = (listener: (event: AudioLevelEvent) => void): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerLevel', listener)
  return () => sub.remove()
}

export const subscribeOverlayAction = (
  listener: (event: { action: OverlayActionType }) => void
): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerOverlayAction', listener)
  return () => sub.remove()
}

export const subscribeProjectionState = (
  listener: (event: { active: boolean; reason: string }) => void
): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerProjectionState', listener)
  return () => sub.remove()
}

export const subscribeNativeResult = (
  listener: (event: NativeResultEvent) => void
): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerNativeResult', listener)
  return () => sub.remove()
}

export const subscribeFloatingState = (
  listener: (event: NativeFloatingStateEvent) => void
): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerFloatingState', listener)
  return () => sub.remove()
}

export const checkSpeechRecognitionAvailable = async (): Promise<SpeechRecognitionCapabilities> => {
  if (!nativeModule?.checkSpeechRecognitionAvailable) {
    return {
      available: false,
      activityFallback: false,
      serviceCount: 0,
      hasPermission: false,
    }
  }
  return nativeModule.checkSpeechRecognitionAvailable()
}

export const startSpeechRecognition = async (
  locale = 'zh-CN'
): Promise<{ listening: boolean; locale: string }> => {
  if (!nativeModule?.startSpeechRecognition) {
    throw new Error('当前安装包未包含原生语音识词模块，请升级至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得录音权限，请在系统设置中开启录音权限后重试')
  }
  return nativeModule.startSpeechRecognition(locale)
}

export const stopSpeechRecognition = async (): Promise<boolean> => {
  if (!nativeModule?.stopSpeechRecognition) return false
  return nativeModule.stopSpeechRecognition()
}

export const cancelSpeechRecognition = async (): Promise<boolean> => {
  if (!nativeModule?.cancelSpeechRecognition) return false
  return nativeModule.cancelSpeechRecognition()
}

export const launchSpeechRecognitionActivity = async (
  locale = 'zh-CN'
): Promise<SpeechActivityResult> => {
  if (!nativeModule?.launchSpeechRecognitionActivity) {
    throw new Error('当前安装包不支持系统语音弹窗识词，请更新至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得录音权限，请在系统设置中开启录音权限后重试')
  }
  return nativeModule.launchSpeechRecognitionActivity(locale)
}

export const subscribeSpeechRecognitionEvent = (
  listener: (event: SpeechRecognitionEvent) => void
): (() => void) => {
  if (!emitter) return () => {}
  const sub = emitter.addListener('audioRecognizerSpeechEvent', listener)
  return () => sub.remove()
}
