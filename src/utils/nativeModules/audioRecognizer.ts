import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native'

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
  isOverlayVisible: boolean
  sdkInt: number
}

export type OverlayActionType = 'start' | 'stop' | 'close' | 'dismissPill' | 'openResult'
export type FloatingOverlayState = 'idle' | 'listening' | 'result' | 'message'

interface NativeAudioRecognizerModule {
  startRecording: () => Promise<{ sampleRate: number; recording: boolean; source?: string }>
  startInternalRecording?: () => Promise<{ sampleRate: number; recording: boolean; source?: string }>
  getSnapshot: (maxDurationMs: number) => Promise<AudioSnapshot>
  stopRecording: () => Promise<{ sampleRate: number; sampleCount: number; durationMs: number }>
  getInternalCaptureCapabilities?: () => Promise<InternalCaptureCapabilities>
  checkOverlayPermission?: () => Promise<boolean>
  openOverlayPermissionSettings?: () => Promise<boolean>
  requestInternalCapturePermission?: () => Promise<{ granted: boolean; active: boolean }>
  showFloatingOverlay?: () => Promise<boolean>
  hideFloatingOverlay?: () => Promise<boolean>
  updateFloatingOverlayState?: (
    state: FloatingOverlayState,
    title: string,
    subtitle: string
  ) => Promise<boolean>
  stopInternalCaptureSession?: () => Promise<boolean>
  bringAppToFront?: () => Promise<boolean>
  addListener?: (eventName: string) => void
  removeListeners?: (count: number) => void
}

const nativeModule = NativeModules.AudioRecognizerModule as NativeAudioRecognizerModule | undefined
const emitter = nativeModule ? new NativeEventEmitter(nativeModule as any) : null

export const isAudioRecognizerAvailable = (): boolean => Boolean(nativeModule)

export const isInternalAudioCaptureSupportedInBinary = (): boolean =>
  Boolean(
    nativeModule &&
      typeof nativeModule.requestInternalCapturePermission === 'function' &&
      typeof nativeModule.startInternalRecording === 'function'
  )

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
      isOverlayVisible: false,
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
