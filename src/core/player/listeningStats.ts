import { AppState } from 'react-native'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { getPosition } from '@/plugins/player'
import { getData, saveDataAtomic } from '@/plugins/storage'
import { listeningDelta, type ListeningSample } from './listeningMetrics'
import type {
  SyncedDeviceListeningLedger,
  SyncedListeningArchiveFile,
  SyncedListeningDay,
} from '@/core/sync/webdavMerge'

export interface ListeningTrackStats {
  name: string
  singer: string
  seconds: number
  source?: string
  plays?: number
  completed?: number
  skipped?: number
}

interface Day {
  seconds: number
  tracks: Record<string, ListeningTrackStats>
  hours?: number[]
}

export type ListeningLedger = Record<string, Day>

const KEY = '@flow_listening_stats_v1'
const DEVICE_ID_KEY = '@flow_listening_device_id_v1'
const REMOTE_DEVICES_KEY = '@flow_listening_remote_devices_v1'
const VALID_SOURCES = new Set(['tx', 'wy', 'bili', 'kw', 'kg', 'mg', 'local'])

let ledger: ListeningLedger = {}
let remoteDevices: Record<string, SyncedDeviceListeningLedger> = {}
let deviceId = ''
let combinedCache: ListeningLedger | null = null
let ready: Promise<void> | undefined
let previous: ListeningSample | null = null
let sessionTrackId = ''
let sessionSeconds = 0
let sessionQualified = false
let generation = 0
let saved = 0
let saving = false
const listeners = new Set<() => void>()
const flushListeners = new Set<() => void>()

const inferSource = (source: unknown, trackId: string): string => {
  if (typeof source === 'string' && VALID_SOURCES.has(source)) return source
  const prefix = String(trackId || '').split('_')[0]
  if (VALID_SOURCES.has(prefix)) return prefix
  return 'local'
}

const createMobileDeviceId = () =>
  `mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const ensureDeviceId = async (): Promise<string> => {
  if (deviceId) return deviceId
  try {
    const stored = await getData<string>(DEVICE_ID_KEY)
    if (typeof stored === 'string' && /^[\da-z._:-]{3,80}$/i.test(stored)) {
      deviceId = stored
      return deviceId
    }
  } catch {
    // ignore storage read error
  }
  deviceId = createMobileDeviceId()
  try {
    await saveDataAtomic([[DEVICE_ID_KEY, deviceId]])
  } catch {
    // retry on next sync
  }
  return deviceId
}

const notifyListeners = () => {
  combinedCache = null
  for (const listener of listeners) listener()
}

export const onListeningStats = (callback: () => void) => {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

export const onListeningFlushed = (callback: () => void) => {
  flushListeners.add(callback)
  return () => {
    flushListeners.delete(callback)
  }
}

export const getLocalListeningStats = (): ListeningLedger => ledger

/**
 * Return the combined listening ledger (this phone + all synced remote devices such as desktop)
 * so ListeningArchive, Mine hours, and ListeningSummary automatically display additive cross-device totals.
 */
export const getListeningStats = (): ListeningLedger => {
  const remoteList = Object.values(remoteDevices)
  if (!remoteList.length) return ledger
  if (combinedCache) return combinedCache

  const combined: ListeningLedger = {}
  const addDay = (
    dateKey: string,
    daySeconds: number,
    tracks: Record<string, { id?: string; name?: string; singer?: string; seconds?: number; source?: string; plays?: number; completed?: number; skipped?: number }>,
    hours?: number[]
  ) => {
    const sec = Number(daySeconds) || 0
    if (sec <= 0) return
    const target = (combined[dateKey] ??= { seconds: 0, tracks: {} })
    target.seconds = Math.round((target.seconds + sec) * 100) / 100
    if (Array.isArray(hours) && hours.length === 24) {
      target.hours ??= Array(24).fill(0)
      for (let h = 0; h < 24; h++) {
        target.hours[h] = Math.round((target.hours[h] + (Number(hours[h]) || 0)) * 100) / 100
      }
    }
    for (const [rawKey, info] of Object.entries(tracks || {})) {
      const tSec = Number(info?.seconds) || 0
      const tPlays = Number(info?.plays) || 0
      if (tSec <= 0 && tPlays <= 0) continue
      const cleanId =
        typeof info?.id === 'string' && info.id.trim()
          ? info.id.trim()
          : rawKey
              .replace(/^track:/, '')
              .replace(/^(tx|wy|kw|kg|mg|bili|local):/, '')
              .trim()
      if (!cleanId) continue
      const trackKey = 'track:' + cleanId
      const existing = target.tracks[trackKey]
      if (existing) {
        existing.seconds = Math.round((existing.seconds + tSec) * 100) / 100
        existing.plays = (existing.plays ?? 0) + tPlays
        existing.completed = (existing.completed ?? 0) + (Number(info?.completed) || 0)
        existing.skipped = (existing.skipped ?? 0) + (Number(info?.skipped) || 0)
        if ((!existing.name || existing.name === '未知歌曲') && info?.name) existing.name = info.name
        if (!existing.singer && info?.singer) existing.singer = info.singer
        if (!existing.source && info?.source) existing.source = info.source
      } else {
        target.tracks[trackKey] = {
          name: info?.name || '未知歌曲',
          singer: info?.singer || '',
          seconds: Math.round(tSec * 100) / 100,
          source: inferSource(info?.source, cleanId),
          plays: tPlays,
          completed: Number(info?.completed) || 0,
          skipped: Number(info?.skipped) || 0,
        }
      }
    }
  }

  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (day) addDay(dateKey, day.seconds, day.tracks, day.hours)
  }
  for (const dev of remoteList) {
    for (const [dateKey, day] of Object.entries(dev?.days || {})) {
      if (day) addDay(dateKey, day.seconds, day.tracks as any, day.hours)
    }
  }

  combinedCache = combined
  return combined
}

async function flush() {
  if (saving || saved === generation) return
  saving = true
  const version = generation
  try {
    await saveDataAtomic([[KEY, ledger]])
    saved = version
    for (const cb of flushListeners) {
      try {
        cb()
      } catch {
        // ignore listener failure
      }
    }
  } catch {
    /* Keep unsaved samples in memory and retry on the next flush. */
  } finally {
    saving = false
  }
}

export async function exportListeningArchiveForSync(): Promise<SyncedListeningArchiveFile> {
  await initListeningStats()
  await flush()
  const selfId = await ensureDeviceId()
  const now = Date.now()
  const days: Record<string, SyncedListeningDay> = {}

  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (!day || (Number(day.seconds) || 0) <= 0) continue
    const tracks: SyncedListeningDay['tracks'] = {}
    for (const [rawKey, info] of Object.entries(day.tracks || {})) {
      const sec = Number(info?.seconds) || 0
      const plays =
        typeof info?.plays === 'number' && info.plays > 0
          ? Math.floor(info.plays)
          : sec >= 30
            ? Math.max(1, Math.round(sec / 180))
            : 0
      if (sec <= 0 && plays <= 0) continue
      const cleanId = rawKey.replace(/^track:/, '').trim()
      if (!cleanId) continue
      const source = inferSource(info?.source, cleanId)
      const trackKey = `${source}:${cleanId}`
      tracks[trackKey] = {
        id: cleanId,
        source,
        name: info?.name || '未知歌曲',
        singer: info?.singer || '',
        seconds: Math.round(sec * 100) / 100,
        plays,
        completed: Math.floor(Number(info?.completed) || 0),
        skipped: Math.floor(Number(info?.skipped) || 0),
      }
    }
    days[dateKey] = {
      seconds: Math.round((Number(day.seconds) || 0) * 100) / 100,
      tracks,
      ...(Array.isArray(day.hours) && day.hours.length === 24 && day.hours.some((v) => v > 0)
        ? { hours: day.hours.map((v) => Math.round((Number(v) || 0) * 100) / 100) }
        : {}),
    }
  }

  const devices: Record<string, SyncedDeviceListeningLedger> = { ...remoteDevices }
  if (Object.keys(days).length > 0) {
    devices[selfId] = {
      deviceId: selfId,
      platform: 'mobile',
      updatedAt: now,
      days,
    }
  }

  return {
    version: 1,
    lastModified: now,
    devices,
  }
}

export async function applyMergedListeningArchive(merged: SyncedListeningArchiveFile): Promise<void> {
  await initListeningStats()
  const selfId = await ensureDeviceId()
  const nextRemote: Record<string, SyncedDeviceListeningLedger> = {}

  for (const [id, dev] of Object.entries(merged?.devices || {})) {
    if (!dev || !Object.keys(dev.days || {}).length) continue
    if (id === selfId) {
      // Preserve any older cloud days for this deviceId that are missing from local storage (e.g. after reinstall)
      const legacyDays: Record<string, SyncedListeningDay> = {}
      for (const [dateKey, day] of Object.entries(dev.days || {})) {
        if (!ledger[dateKey] && (Number(day?.seconds) || 0) > 0) {
          legacyDays[dateKey] = day
        }
      }
      if (Object.keys(legacyDays).length > 0) {
        const legacyId = `legacy_${selfId}`
        nextRemote[legacyId] = {
          deviceId: legacyId,
          platform: 'mobile',
          updatedAt: dev.updatedAt || Date.now(),
          days: legacyDays,
        }
      }
      continue
    }
    nextRemote[id] = dev
  }

  remoteDevices = nextRemote
  try {
    await saveDataAtomic([[REMOTE_DEVICES_KEY, remoteDevices]])
  } catch {
    // Keep merged remote devices in memory for the session
  }
  notifyListeners()
}

export function initListeningStats() {
  return (ready ??= (async () => {
    ledger = (await getData<ListeningLedger>(KEY)) || {}
    try {
      const storedRemote = await getData<Record<string, SyncedDeviceListeningLedger>>(REMOTE_DEVICES_KEY)
      if (storedRemote && typeof storedRemote === 'object') {
        remoteDevices = storedRemote
      }
      const storedDeviceId = await getData<string>(DEVICE_ID_KEY)
      if (typeof storedDeviceId === 'string' && /^[\da-z._:-]{3,80}$/i.test(storedDeviceId)) {
        deviceId = storedDeviceId
      }
    } catch {
      // ignore optional sync storage read errors
    }
    combinedCache = null

    const sample = (position: number) => {
      const current = {
        time: Date.now(),
        position,
        playing: playerState.isPlay,
        id: String(playerState.musicInfo.id || ''),
        rate: playerState.playRate || 1,
      }
      const seconds = listeningDelta(previous, current)
      previous = current
      if (!seconds || !current.id) return

      if (sessionTrackId !== current.id) {
        sessionTrackId = current.id
        sessionSeconds = 0
        sessionQualified = false
      }
      sessionSeconds += seconds

      const date = new Date(current.time)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const day = (ledger[key] ??= { seconds: 0, tracks: {} })
      const source = inferSource(
        (playerState.playMusicInfo?.musicInfo as any)?.source ?? (playerState.musicInfo as any)?.source,
        current.id
      )
      const track = (day.tracks['track:' + current.id] ??= {
        name: playerState.musicInfo.name,
        singer: playerState.musicInfo.singer,
        seconds: 0,
        source,
        plays: 0,
      })
      if (!track.source) track.source = source
      track.seconds += seconds
      if (!sessionQualified && sessionSeconds >= 30) {
        sessionQualified = true
        track.plays = (track.plays ?? 0) + 1
      }
      day.seconds += seconds
      day.hours ??= Array(24).fill(0)
      const hour = date.getHours()
      if (hour >= 0 && hour < 24) day.hours[hour] = (day.hours[hour] ?? 0) + seconds

      generation++
      for (const oldKey of Object.keys(ledger).sort().slice(0, -366)) delete ledger[oldKey]
      notifyListeners()
    }

    global.state_event.on('playProgressChanged', (progress) => sample(progress.nowPlayTime))
    // The upstream progress timer stops when the display turns off. Query the
    // player independently so background listening remains measurable.
    let polling = false
    BackgroundTimer.setInterval(() => {
      if (!playerState.isPlay || polling) return
      polling = true
      const id = playerState.musicInfo.id
      void getPosition()
        .then((position) => {
          if (id === playerState.musicInfo.id && playerState.isPlay) sample(position)
        })
        .catch(() => {})
        .finally(() => {
          polling = false
        })
    }, 5000)

    for (const event of ['pause', 'stop', 'error', 'setProgress'] as const) {
      global.app_event.on(event, () => {
        previous = null
        void flush()
      })
    }
    global.app_event.on('musicToggled', () => {
      previous = null
      sessionTrackId = ''
      sessionSeconds = 0
      sessionQualified = false
      void flush()
    })
    AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flush()
    })
    setInterval(() => {
      void flush()
    }, 30000)
  })())
}
