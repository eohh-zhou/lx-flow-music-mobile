export interface SyncedListeningTrack {
  id: string
  source: string
  name: string
  singer: string
  seconds: number
  plays: number
  completed: number
  skipped: number
}

export interface SyncedListeningDay {
  seconds: number
  tracks: Record<string, SyncedListeningTrack>
  hours?: number[]
}

export interface SyncedDeviceListeningLedger {
  deviceId: string
  platform: 'desktop' | 'mobile'
  updatedAt: number
  days: Record<string, SyncedListeningDay>
}

export interface SyncedListeningArchiveFile {
  version: 1
  lastModified: number
  devices: Record<string, SyncedDeviceListeningLedger>
}

const RESERVED_IDS = new Set(['__proto__', 'prototype', 'constructor'])
const LISTENING_SOURCES = new Set(['tx', 'wy', 'bili', 'kw', 'kg', 'mg', 'local'])
const DAY_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const DEVICE_ID_RE = /^[\da-z._:-]{3,80}$/i
const MAX_LISTENING_DEVICES = 32
const MAX_LISTENING_DAYS_PER_DEVICE = 400
const MAX_LISTENING_TRACKS_PER_DAY = 500

const stableSerialize = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  const keys = Object.keys(value as Record<string, unknown>).sort()
  return `{${keys
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableSerialize((value as Record<string, unknown>)[k])}`)
    .join(',')}}`
}

const mergeTrackListAdditive = <T extends { id: string }>(
  primary: T[] | undefined,
  secondary: T[] | undefined
): T[] => {
  const seen = new Set<string>()
  const merged: T[] = []
  for (const item of primary ?? []) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  for (const item of secondary ?? []) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  return merged
}

const filterRemoteOnlineTracks = <T extends { id: string; source?: string }>(arr: T[] | undefined): T[] =>
  (arr ?? []).filter((item) => item?.id && item.source !== 'local')

/**
 * Strip device-local audio tracks (`source === 'local'`) before uploading playlists.json to WebDAV
 * so device-specific file paths never leak to other phones or bloat cloud snapshots.
 */
export const stripLocalTracksForUpload = (lists: LX.List.ListDataFull): LX.List.ListDataFull => ({
  defaultList: filterRemoteOnlineTracks(lists.defaultList),
  loveList: filterRemoteOnlineTracks(lists.loveList),
  tempList: filterRemoteOnlineTracks(lists.tempList),
  userList: (lists.userList ?? [])
    .map((u) => ({
      ...u,
      list: filterRemoteOnlineTracks(u.list),
    }))
    .filter((u, idx) => {
      const orig = lists.userList?.[idx]?.list ?? []
      // Keep empty playlists and playlists that have online tracks; skip purely device-local folders
      return u.list.length > 0 || orig.length === 0
    }),
})

/**
 * Additive union merge for playlists & tracks on mobile (matching desktop mergeWebDAVLists).
 * Uses remote's online ordering as the canonical base and appends local-only tracks/playlists
 * so desktop and mobile converge deterministically in one round with zero ping-pong uploads.
 * - Keeps all local & remote online songs in defaultList, loveList, tempList (deduplicated by track.id).
 * - Preserves this device's local audio tracks (`source === 'local'`) while ignoring remote device-local paths.
 * - Matches custom playlists by id first, then by trimmed name; unions their songs and appends local-only playlists.
 */
export const mergeListsAdditive = (
  local: LX.List.ListDataFull,
  remote: Partial<LX.List.ListDataFull> | null | undefined
): LX.List.ListDataFull => {
  if (!remote) {
    return {
      defaultList: [...(local.defaultList ?? [])],
      loveList: [...(local.loveList ?? [])],
      tempList: [...(local.tempList ?? [])],
      userList: (local.userList ?? []).map((u) => ({ ...u, list: [...(u.list ?? [])] })),
    }
  }

  const defaultList = mergeTrackListAdditive(filterRemoteOnlineTracks(remote.defaultList), local.defaultList)
  const loveList = mergeTrackListAdditive(filterRemoteOnlineTracks(remote.loveList), local.loveList)
  const tempList = mergeTrackListAdditive(local.tempList, filterRemoteOnlineTracks(remote.tempList))

  const mergedUserList: LX.List.UserListInfoFull[] = (remote.userList ?? [])
    .filter((u) => Boolean(u?.id))
    .map((u) => ({
      ...u,
      list: filterRemoteOnlineTracks(u.list),
    }))
  const byId = new Map<string, LX.List.UserListInfoFull>()
  const byName = new Map<string, LX.List.UserListInfoFull>()
  for (const item of mergedUserList) {
    byId.set(item.id, item)
    const trimmed = String(item.name ?? '').trim()
    if (trimmed && !byName.has(trimmed)) byName.set(trimmed, item)
  }

  for (const localList of local.userList ?? []) {
    if (!localList?.id) continue
    const trimmed = String(localList.name ?? '').trim()
    const target = byId.get(localList.id) ?? (trimmed ? byName.get(trimmed) : undefined)
    if (target) {
      target.list = mergeTrackListAdditive(target.list, localList.list)
      if (!target.source && localList.source) {
        target.source = localList.source
        if (localList.sourceListId != null) target.sourceListId = localList.sourceListId
      }
    } else {
      const added: LX.List.UserListInfoFull = {
        ...localList,
        list: [...(localList.list ?? [])],
      }
      mergedUserList.push(added)
      byId.set(added.id, added)
      if (trimmed && !byName.has(trimmed)) byName.set(trimmed, added)
    }
  }

  return {
    defaultList,
    loveList,
    tempList,
    userList: mergedUserList,
  }
}

/**
 * Strip device-local tracks when comparing online playlist equivalence across devices.
 */
export const canonicalOnlineListsJSON = (lists: Partial<LX.List.ListDataFull> | null | undefined): string => {
  const filterOnline = (arr: any[] | undefined) =>
    (Array.isArray(arr) ? arr : [])
      .filter((t) => t && t.source !== 'local' && t.id)
      .map((t) => ({ id: t.id, source: t.source, name: t.name ?? '', singer: t.singer ?? '' }))

  const userList = (Array.isArray(lists?.userList) ? lists!.userList : []).map((u) => ({
    id: u.id,
    name: u.name ?? '',
    list: filterOnline(u.list),
  }))

  return stableSerialize({
    defaultList: filterOnline(lists?.defaultList),
    loveList: filterOnline(lists?.loveList),
    userList,
  })
}

export const inferListeningSource = (source: unknown, trackId: string): string => {
  if (typeof source === 'string' && LISTENING_SOURCES.has(source)) return source
  const prefix = String(trackId || '').split('_')[0]
  if (LISTENING_SOURCES.has(prefix)) return prefix
  return 'local'
}

export const normalizeListeningTrackKey = (source: string, id: string): string => {
  const cleanId = String(id || '').replace(/^track:/, '').trim()
  const cleanSource = inferListeningSource(source, cleanId)
  return `${cleanSource}:${cleanId}`
}

const clampNonNeg = (value: unknown, max = 86400 * 365): number => {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(max, Math.round(n * 100) / 100)
}

const clampCount = (value: unknown, max = 100000): number => {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(max, Math.floor(n))
}

const normalizeHours = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value) || value.length !== 24) return undefined
  const out = value.map((v) => clampNonNeg(v, 86400))
  return out.some((v) => v > 0) ? out : undefined
}

const normalizeListeningTrack = (rawKey: string, value: any): SyncedListeningTrack | null => {
  if (!value || typeof value !== 'object') return null
  const rawId =
    typeof value.id === 'string' && value.id.trim()
      ? value.id.trim()
      : rawKey
          .replace(/^track:/, '')
          .replace(/^(tx|wy|kw|kg|mg|bili|local):/, '')
          .trim()
  if (!rawId || rawId.length > 500 || RESERVED_IDS.has(rawId)) return null
  const source = inferListeningSource(value.source, rawId)
  const seconds = clampNonNeg(value.seconds, 86400)
  const plays = clampCount(value.plays, 10000)
  const completed = clampCount(value.completed, 10000)
  const skipped = clampCount(value.skipped, 10000)
  if (seconds <= 0 && plays <= 0 && completed <= 0 && skipped <= 0) return null
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 120) : ''
  const singer = typeof value.singer === 'string' ? value.singer.trim().slice(0, 120) : ''
  return {
    id: rawId,
    source,
    name: name || '未知歌曲',
    singer,
    seconds,
    plays,
    completed,
    skipped,
  }
}

export const normalizeDeviceListeningLedger = (
  deviceId: string,
  raw: any
): SyncedDeviceListeningLedger | null => {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.deviceId || deviceId || '').trim()
  if (!DEVICE_ID_RE.test(id) || RESERVED_IDS.has(id)) return null
  const platform: 'desktop' | 'mobile' = raw.platform === 'desktop' ? 'desktop' : 'mobile'
  const updatedAt =
    Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) >= 0
      ? Math.floor(Number(raw.updatedAt))
      : 0
  const daysRaw = raw.days && typeof raw.days === 'object' ? raw.days : {}
  const dayKeys = Object.keys(daysRaw)
    .filter((key) => DAY_KEY_RE.test(key))
    .sort()
    .slice(-MAX_LISTENING_DAYS_PER_DEVICE)

  const days: Record<string, SyncedListeningDay> = {}
  for (const dateKey of dayKeys) {
    const dayObj = daysRaw[dateKey]
    if (!dayObj || typeof dayObj !== 'object') continue
    const tracksRaw = dayObj.tracks && typeof dayObj.tracks === 'object' ? dayObj.tracks : {}
    const tracks: Record<string, SyncedListeningTrack> = {}
    let trackCount = 0
    let trackSecondsSum = 0
    for (const [rawKey, rawTrack] of Object.entries(tracksRaw)) {
      if (trackCount >= MAX_LISTENING_TRACKS_PER_DAY) break
      const normalized = normalizeListeningTrack(rawKey, rawTrack)
      if (!normalized) continue
      const key = normalizeListeningTrackKey(normalized.source, normalized.id)
      const prev = tracks[key]
      if (prev) {
        prev.seconds = Math.max(prev.seconds, normalized.seconds)
        prev.plays = Math.max(prev.plays, normalized.plays)
        prev.completed = Math.max(prev.completed, normalized.completed)
        prev.skipped = Math.max(prev.skipped, normalized.skipped)
        if (prev.name === '未知歌曲' && normalized.name !== '未知歌曲') prev.name = normalized.name
        if (!prev.singer && normalized.singer) prev.singer = normalized.singer
      } else {
        tracks[key] = normalized
        trackCount++
      }
    }
    for (const t of Object.values(tracks)) trackSecondsSum += t.seconds
    const seconds = Math.max(clampNonNeg(dayObj.seconds, 86400), Math.round(trackSecondsSum * 100) / 100)
    const hours = normalizeHours(dayObj.hours)
    if (seconds <= 0 && trackCount === 0) continue
    days[dateKey] = {
      seconds,
      tracks,
      ...(hours ? { hours } : {}),
    }
  }

  return {
    deviceId: id,
    platform,
    updatedAt,
    days,
  }
}

export const normalizeListeningArchiveFile = (raw: any): SyncedListeningArchiveFile => {
  if (!raw || typeof raw !== 'object') {
    return { version: 1, lastModified: 0, devices: {} }
  }
  const lastModified =
    Number.isFinite(Number(raw.lastModified)) && Number(raw.lastModified) >= 0
      ? Number(raw.lastModified)
      : 0
  const rawDevices = raw.devices && typeof raw.devices === 'object' ? raw.devices : {}
  const devices: Record<string, SyncedDeviceListeningLedger> = {}
  const entries = Object.entries(rawDevices)
    .map(([key, val]) => normalizeDeviceListeningLedger(key, val))
    .filter((entry): entry is SyncedDeviceListeningLedger => Boolean(entry))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_LISTENING_DEVICES)

  for (const device of entries) {
    devices[device.deviceId] = device
  }

  return {
    version: 1,
    lastModified,
    devices,
  }
}

export const canonicalListeningArchiveJSON = (archive: SyncedListeningArchiveFile): string => {
  const normalized = normalizeListeningArchiveFile(archive)
  const content: Record<string, { platform: string; days: Record<string, SyncedListeningDay> }> = {}
  for (const deviceId of Object.keys(normalized.devices).sort()) {
    const dev = normalized.devices[deviceId]
    content[deviceId] = {
      platform: dev.platform,
      days: dev.days,
    }
  }
  return stableSerialize(content)
}

const mergeDeviceLedgers = (
  a: SyncedDeviceListeningLedger,
  b: SyncedDeviceListeningLedger
): SyncedDeviceListeningLedger => {
  const dayKeys = [...new Set([...Object.keys(a.days), ...Object.keys(b.days)])]
    .sort()
    .slice(-MAX_LISTENING_DAYS_PER_DEVICE)

  const days: Record<string, SyncedListeningDay> = {}
  for (const dateKey of dayKeys) {
    const da = a.days[dateKey]
    const db = b.days[dateKey]
    if (!da) {
      days[dateKey] = db
      continue
    }
    if (!db) {
      days[dateKey] = da
      continue
    }
    const tracks: Record<string, SyncedListeningTrack> = {}
    const trackKeys = [...new Set([...Object.keys(da.tracks), ...Object.keys(db.tracks)])]
    let sumTrackSeconds = 0
    for (const tk of trackKeys) {
      const ta = da.tracks[tk]
      const tb = db.tracks[tk]
      if (!ta) {
        tracks[tk] = { ...tb }
      } else if (!tb) {
        tracks[tk] = { ...ta }
      } else {
        tracks[tk] = {
          id: ta.id || tb.id,
          source: ta.source !== 'local' ? ta.source : tb.source,
          name: ta.name && ta.name !== '未知歌曲' ? ta.name : tb.name,
          singer: ta.singer || tb.singer,
          seconds: Math.max(ta.seconds, tb.seconds),
          plays: Math.max(ta.plays, tb.plays),
          completed: Math.max(ta.completed, tb.completed),
          skipped: Math.max(ta.skipped, tb.skipped),
        }
      }
      sumTrackSeconds += tracks[tk].seconds
    }
    let hours: number[] | undefined
    if (da.hours || db.hours) {
      const ha = da.hours ?? Array(24).fill(0)
      const hb = db.hours ?? Array(24).fill(0)
      hours = Array.from({ length: 24 }, (_, idx) => Math.max(ha[idx] ?? 0, hb[idx] ?? 0))
    }
    days[dateKey] = {
      seconds: Math.max(da.seconds, db.seconds, Math.round(sumTrackSeconds * 100) / 100),
      tracks,
      ...(hours ? { hours } : {}),
    }
  }

  return {
    deviceId: a.deviceId,
    platform: a.updatedAt >= b.updatedAt ? a.platform : b.platform,
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    days,
  }
}

export const mergeListeningArchives = (
  localRaw: SyncedListeningArchiveFile | null | undefined,
  remoteRaw: SyncedListeningArchiveFile | null | undefined
): SyncedListeningArchiveFile => {
  const local = normalizeListeningArchiveFile(localRaw)
  const remote = normalizeListeningArchiveFile(remoteRaw)
  const devices: Record<string, SyncedDeviceListeningLedger> = {}
  const ids = new Set([...Object.keys(local.devices), ...Object.keys(remote.devices)])
  for (const id of ids) {
    const a = local.devices[id]
    const b = remote.devices[id]
    if (a && b) devices[id] = mergeDeviceLedgers(a, b)
    else if (a) devices[id] = a
    else if (b) devices[id] = b
  }
  return normalizeListeningArchiveFile({
    version: 1,
    lastModified: Math.max(local.lastModified, remote.lastModified),
    devices,
  })
}
