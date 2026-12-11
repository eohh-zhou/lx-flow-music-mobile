import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native'

export interface AudioLevelEvent {
  level: number
  peak: number
  elapsedMs: number
  sampleCount: number
}

export interface AudioSnapshot {
  pcmBase64: string
  sampleRate: number
  durationMs: number
  sampleCount: number
}

interface NativeAudioRecognizerModule {
  startRecording: () => Promise<{ sampleRate: number; recording: boolean }>
  getSnapshot: (maxDurationMs: number) => Promise<AudioSnapshot>
  stopRecording: () => Promise<{ sampleRate: number; sampleCount: number; durationMs: number }>
  addListener?: (eventName: string) => void
  removeListeners?: (count: number) => void
}

const nativeModule = NativeModules.AudioRecognizerModule as NativeAudioRecognizerModule | undefined
const emitter = nativeModule ? new NativeEventEmitter(nativeModule as any) : null

export const isAudioRecognizerAvailable = (): boolean => Boolean(nativeModule)

export const requestMicrophonePermission = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') return true
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
  if (already) return true
  const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: '需要麦克风权限',
    message: '「听歌识曲」需要使用手机麦克风采集周围音乐旋律以识别歌曲。',
    buttonPositive: '允许',
    buttonNegative: '暂不',
  })
  return status === PermissionsAndroid.RESULTS.GRANTED
}

export const startAudioCapture = async (): Promise<{ sampleRate: number; recording: boolean }> => {
  if (!nativeModule) {
    throw new Error('当前安装包未包含原生听歌识曲模块，请升级至最新版本')
  }
  const granted = await requestMicrophonePermission()
  if (!granted) {
    throw new Error('未获得麦克风录音权限，请在系统设置中开启麦克风权限后重试')
  }
  return nativeModule.startRecording()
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
