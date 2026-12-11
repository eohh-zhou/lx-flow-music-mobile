import { getData, removeData, saveData } from '@/plugins/storage'
import type { RecognitionHistoryItem, RecognizedTrack } from './types'

const HISTORY_STORAGE_KEY = '@flow_song_recognizer_history_v1'
const MAX_HISTORY_ITEMS = 80

let cachedHistory: RecognitionHistoryItem[] | null = null
const listeners = new Set<() => void>()

const notify = () => {
  for (const fn of listeners) fn()
}

const normalizeKey = (title: string, artist: string): string =>
  `${title}__${artist}`
    .toLowerCase()
    .replace(/[\s\-_()（）【】[\]·/、]+/g, '')

export const subscribeRecognitionHistory = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const loadRecognitionHistory = async (): Promise<RecognitionHistoryItem[]> => {
  if (cachedHistory) return cachedHistory
  try {
    const saved = await getData<RecognitionHistoryItem[]>(HISTORY_STORAGE_KEY)
    cachedHistory = Array.isArray(saved) ? saved.filter((item) => item && item.title) : []
  } catch {
    cachedHistory = []
  }
  return cachedHistory
}

export const getCachedRecognitionHistory = (): RecognitionHistoryItem[] => cachedHistory ?? []

export const recordRecognitionHistory = async (
  track: RecognizedTrack
): Promise<RecognitionHistoryItem[]> => {
  const current = await loadRecognitionHistory()
  const key = normalizeKey(track.title, track.artist)
  const nextItem: RecognitionHistoryItem = {
    ...track,
    recognizedAt: track.recognizedAt || Date.now(),
    historyId: `${track.id}_${Date.now()}`,
  }

  const deduped = current.filter((item) => normalizeKey(item.title, item.artist) !== key)
  cachedHistory = [nextItem, ...deduped].slice(0, MAX_HISTORY_ITEMS)
  await saveData(HISTORY_STORAGE_KEY, cachedHistory).catch(() => {})
  notify()
  return cachedHistory
}

export const removeRecognitionHistoryItem = async (
  historyId: string
): Promise<RecognitionHistoryItem[]> => {
  const current = await loadRecognitionHistory()
  cachedHistory = current.filter((item) => item.historyId !== historyId)
  await saveData(HISTORY_STORAGE_KEY, cachedHistory).catch(() => {})
  notify()
  return cachedHistory
}

export const clearRecognitionHistory = async (): Promise<void> => {
  cachedHistory = []
  await removeData(HISTORY_STORAGE_KEY).catch(() => {})
  notify()
}
