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

export interface WebDAVListsBase {
  canonical: string
  defaultIds: string[]
  loveIds: string[]
  userLists: Array<{
    id: string
    name: string
    trackIds: string[]
  }>
}

export interface WebDAVTombstones {
  playlists: Record<string, number>
  tracks: Record<string, Record<string, number>>
}

const MAX_TOMBSTONE_PLAYLISTS = 500
const MAX_TOMBSTONE_TRACKS_PER_LIST = 1000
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

const enrichTrackWithLocalMeta = <T extends { id: string; meta?: Record<string, any> }>(
  primary: T,
  localLookup?: Map<string, T>
): T => {
  if (!localLookup) return primary
  const localItem = localLookup.get(primary.id)
  if (!localItem || localItem === primary) return primary
  const pMeta = primary.meta ?? {}
  const lMeta = localItem.meta ?? {}
  const needsPic = !pMeta.picUrl && Boolean(lMeta.picUrl)
  const needsFee = pMeta.fee == null && lMeta.fee != null
  const needsOrigin = pMeta.originCoverType == null && lMeta.originCoverType != null
  const needsMv = pMeta.mv == null && lMeta.mv != null
  if (!needsPic && !needsFee && !needsOrigin && !needsMv) return primary
  return {
    ...primary,
    meta: {
      ...pMeta,
      ...(needsPic ? { picUrl: lMeta.picUrl } : {}),
      ...(needsFee ? { fee: lMeta.fee } : {}),
      ...(needsOrigin ? { originCoverType: lMeta.originCoverType } : {}),
      ...(needsMv ? { mv: lMeta.mv } : {}),
    },
  }
}

const buildLocalTrackLookup = (local: LX.List.ListDataFull): Map<string, LX.Music.MusicInfo> => {
  const map = new Map<string, LX.Music.MusicInfo>()
  const add = (arr?: LX.Music.MusicInfo[]) => {
    for (const item of arr ?? []) {
      if (item?.id && !map.has(item.id)) map.set(item.id, item)
    }
  }
  add(local.defaultList)
  add(local.loveList)
  for (const u of local.userList ?? []) add(u?.list)
  return map
}

const mergeTrackListAdditive = <T extends { id: string; meta?: Record<string, any> }>(
  primary: T[] | undefined,
  secondary: T[] | undefined,
  localLookup?: Map<string, T>
): T[] => {
  const seen = new Set<string>()
  const merged: T[] = []
  for (const item of primary ?? []) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(enrichTrackWithLocalMeta(item, localLookup))
  }
  for (const item of secondary ?? []) {
    if (!item?.id || seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(enrichTrackWithLocalMeta(item, localLookup))
  }
  return merged
}

const filterRemoteOnlineTracks = <T extends { id: string; source?: string }>(arr: T[] | undefined): T[] =>
  (arr ?? []).filter((item) => item?.id && item.source !== 'local')

const filterDeviceLocalTracks = <T extends { id: string; source?: string }>(arr: T[] | undefined): T[] =>
  (arr ?? []).filter((item) => item?.id && item.source === 'local')

const arraysEqual = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export const normalizeWebDAVTombstones = (raw: any): WebDAVTombstones => {
  const playlists: Record<string, number> = {}
  const tracks: Record<string, Record<string, number>> = {}
  if (!raw || typeof raw !== 'object') return { playlists, tracks }

  if (raw.playlists && typeof raw.playlists === 'object') {
    const entries = Object.entries(raw.playlists)
      .filter(([k, v]) => k && !RESERVED_IDS.has(k) && Number.isFinite(Number(v)) && Number(v) > 0)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, MAX_TOMBSTONE_PLAYLISTS)
    for (const [k, v] of entries) playlists[k] = Math.floor(Number(v))
  }

  if (raw.tracks && typeof raw.tracks === 'object') {
    for (const [listId, mapVal] of Object.entries(raw.tracks)) {
      if (!listId || RESERVED_IDS.has(listId) || !mapVal || typeof mapVal !== 'object') continue
      const entries = Object.entries(mapVal as Record<string, unknown>)
        .filter(([tk, ts]) => tk && !RESERVED_IDS.has(tk) && Number.isFinite(Number(ts)) && Number(ts) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, MAX_TOMBSTONE_TRACKS_PER_LIST)
      if (!entries.length) continue
      const bucket: Record<string, number> = {}
      for (const [tk, ts] of entries) bucket[tk] = Math.floor(Number(ts))
      tracks[listId] = bucket
    }
  }

  return { playlists, tracks }
}

export const hasAnyTombstones = (tombstones?: WebDAVTombstones | null): boolean => {
  if (!tombstones) return false
  if (Object.keys(tombstones.playlists ?? {}).length > 0) return true
  return Object.values(tombstones.tracks ?? {}).some((bucket) => Object.keys(bucket ?? {}).length > 0)
}

export const canonicalTombstonesJSON = (tombstones?: WebDAVTombstones | null): string =>
  stableSerialize(normalizeWebDAVTombstones(tombstones))

export const buildWebDAVListsBase = (lists: Partial<LX.List.ListDataFull> | null | undefined): WebDAVListsBase => {
  const onlineIds = (arr?: LX.Music.MusicInfo[]) =>
    filterRemoteOnlineTracks(arr).map((t) => t.id)

  const userLists = (lists?.userList ?? [])
    .filter((u) => Boolean(u?.id))
    .map((u) => ({
      id: u.id,
      name: String(u.name ?? ''),
      trackIds: onlineIds(u.list),
    }))
    .filter((u, idx) => {
      const orig = lists?.userList?.[idx]?.list ?? []
      return u.trackIds.length > 0 || orig.length === 0
    })

  return {
    canonical: canonicalOnlineListsJSON(lists),
    defaultIds: onlineIds(lists?.defaultList),
    loveIds: onlineIds(lists?.loveList),
    userLists,
  }
}

export const normalizeWebDAVListsBase = (raw: any): WebDAVListsBase | null => {
  if (!raw || typeof raw !== 'object' || typeof raw.canonical !== 'string' || !raw.canonical) return null
  if (!Array.isArray(raw.defaultIds) || !Array.isArray(raw.loveIds) || !Array.isArray(raw.userLists)) return null
  return {
    canonical: raw.canonical,
    defaultIds: raw.defaultIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0),
    loveIds: raw.loveIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0),
    userLists: raw.userLists
      .filter((u: any) => u && typeof u.id === 'string' && u.id.length > 0)
      .map((u: any) => ({
        id: u.id,
        name: typeof u.name === 'string' ? u.name : '',
        trackIds: Array.isArray(u.trackIds)
          ? u.trackIds.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0)
          : [],
      })),
  }
}

const pruneTombstonesForLiveLists = (
  tombstones: WebDAVTombstones,
  liveOnlineLists: LX.List.ListDataFull
): WebDAVTombstones => {
  const next = normalizeWebDAVTombstones(tombstones)
  const liveUserIds = new Set((liveOnlineLists.userList ?? []).map((u) => u.id))
  for (const id of liveUserIds) {
    delete next.playlists[id]
  }
  const clearTracksForList = (listId: string, arr?: LX.Music.MusicInfo[]) => {
    const bucket = next.tracks[listId]
    if (!bucket) return
    for (const t of arr ?? []) {
      if (t?.id) delete bucket[t.id]
    }
    if (Object.keys(bucket).length === 0) delete next.tracks[listId]
  }
  clearTracksForList('default', liveOnlineLists.defaultList)
  clearTracksForList('love', liveOnlineLists.loveList)
  for (const u of liveOnlineLists.userList ?? []) {
    clearTracksForList(u.id, u.list)
  }
  return normalizeWebDAVTombstones(next)
}

const mergeTrackArrayThreeWay = (
  listId: string,
  baseIds: string[],
  localOnline: LX.Music.MusicInfo[],
  remoteOnline: LX.Music.MusicInfo[],
  remoteTombstones: WebDAVTombstones,
  nextTombstones: WebDAVTombstones,
  localLookup: Map<string, LX.Music.MusicInfo>,
  now: number
): LX.Music.MusicInfo[] => {
  const baseSet = new Set(baseIds)
  const localMap = new Map<string, LX.Music.MusicInfo>()
  for (const t of localOnline) if (t?.id && !localMap.has(t.id)) localMap.set(t.id, t)
  const remoteMap = new Map<string, LX.Music.MusicInfo>()
  for (const t of remoteOnline) if (t?.id && !remoteMap.has(t.id)) remoteMap.set(t.id, t)

  const remoteTrackTombs = remoteTombstones.tracks[listId] ?? {}
  const localDeleted = new Set<string>()
  for (const id of baseSet) {
    if (!localMap.has(id)) {
      localDeleted.add(id)
      nextTombstones.tracks[listId] ??= {}
      nextTombstones.tracks[listId][id] = Math.max(nextTombstones.tracks[listId][id] ?? 0, now)
    }
  }

  const remoteDeleted = new Set<string>()
  for (const id of baseSet) {
    if (!remoteMap.has(id) && remoteTrackTombs[id]) {
      remoteDeleted.add(id)
    }
  }

  // Decide canonical ordering:
  // If remote kept the exact same relative order for surviving base items while local reordered them,
  // preserve local's reorder and append remote's new tracks; otherwise use remote as base order for 1-round convergence.
  const survivingBase = baseIds.filter((id) => localMap.has(id) && remoteMap.has(id))
  const remoteSurvivingOrder = remoteOnline.map((t) => t.id).filter((id) => localMap.has(id) && baseSet.has(id))
  const localSurvivingOrder = localOnline.map((t) => t.id).filter((id) => remoteMap.has(id) && baseSet.has(id))
  const remoteReordered = !arraysEqual(remoteSurvivingOrder, survivingBase)
  const localReordered = !arraysEqual(localSurvivingOrder, survivingBase)

  const preferLocalOrder = localReordered && !remoteReordered
  const primary = preferLocalOrder ? localOnline : remoteOnline
  const secondary = preferLocalOrder ? remoteOnline : localOnline

  const result: LX.Music.MusicInfo[] = []
  const seen = new Set<string>()
  const pushIfAlive = (track: LX.Music.MusicInfo, fromLocal: boolean) => {
    if (!track?.id || seen.has(track.id)) return
    if (localDeleted.has(track.id)) return
    if (remoteDeleted.has(track.id) && !(fromLocal && !baseSet.has(track.id))) return
    seen.add(track.id)
    result.push(enrichTrackWithLocalMeta(track, localLookup))
  }

  for (const t of primary) pushIfAlive(t, preferLocalOrder)
  for (const t of secondary) pushIfAlive(t, !preferLocalOrder)
  return result
}

const attachDeviceLocalTracks = (
  onlineResult: LX.List.ListDataFull,
  originalLocal: LX.List.ListDataFull
): LX.List.ListDataFull => {
  const appendLocal = (online: LX.Music.MusicInfo[], orig?: LX.Music.MusicInfo[]) => {
    const seen = new Set(online.map((t) => t.id))
    const extras = filterDeviceLocalTracks(orig).filter((t) => !seen.has(t.id))
    return [...online, ...extras]
  }

  const localUserById = new Map<string, LX.List.UserListInfoFull>()
  for (const u of originalLocal.userList ?? []) {
    if (u?.id) localUserById.set(u.id, u)
  }

  const mergedUserIds = new Set<string>()
  const userList: LX.List.UserListInfoFull[] = (onlineResult.userList ?? []).map((u) => {
    mergedUserIds.add(u.id)
    const origLocal = localUserById.get(u.id)
    return {
      ...u,
      list: appendLocal(u.list ?? [], origLocal?.list),
    }
  })

  // Keep purely device-local audio playlists (e.g. imported local folders) that are never uploaded
  for (const origLocal of originalLocal.userList ?? []) {
    if (!origLocal?.id || mergedUserIds.has(origLocal.id)) continue
    const origTracks = origLocal.list ?? []
    const localOnly = filterDeviceLocalTracks(origTracks)
    if (localOnly.length > 0 && localOnly.length === origTracks.length) {
      userList.push({ ...origLocal, list: [...localOnly] })
    }
  }

  return {
    defaultList: appendLocal(onlineResult.defaultList ?? [], originalLocal.defaultList),
    loveList: appendLocal(onlineResult.loveList ?? [], originalLocal.loveList),
    tempList: [...(originalLocal.tempList ?? [])],
    userList,
  }
}

/**
 * Base-aware 3-way WebDAV playlist merge with lightweight deletion tombstones:
 * - First sync (no base): pure additive union (zero data loss across devices).
 * - Remote unchanged since last sync (`remoteCanon === base.canonical`):
 *   local state is authoritative (preserves local deletions, track reorders, renames, and online playlist updates)
 *   and records explicit deletions into tombstones so the other device won't resurrect them.
 * - Local unchanged since last sync (`localCanon === base.canonical`):
 *   adopts remote's ordering and tombstoned deletions cleanly while preserving non-tombstoned local playlists
 *   (safe fallback if an older client without tombstones overwrote remote).
 * - Both sides changed: 3-way merge that additively preserves new playlists & songs from both sides
 *   while honoring explicit deletions and converging deterministically with zero ping-pong.
 */
export const mergeListsWithBase = (
  local: LX.List.ListDataFull,
  remote: Partial<LX.List.ListDataFull> | null | undefined,
  base: WebDAVListsBase | null | undefined,
  remoteTombstonesRaw?: Partial<WebDAVTombstones> | null,
  now = Date.now()
): {
  lists: LX.List.ListDataFull
  tombstones: WebDAVTombstones
} => {
  const remoteTombstones = normalizeWebDAVTombstones(remoteTombstonesRaw)
  const localOnline = stripLocalTracksForUpload(local)
  const localLookup = buildLocalTrackLookup(local)

  if (!remote) {
    const nextTombstones = pruneTombstonesForLiveLists(remoteTombstones, localOnline)
    return {
      lists: attachDeviceLocalTracks(localOnline, local),
      tombstones: nextTombstones,
    }
  }

  const remoteOnline: LX.List.ListDataFull = {
    defaultList: filterRemoteOnlineTracks(remote.defaultList),
    loveList: filterRemoteOnlineTracks(remote.loveList),
    tempList: filterRemoteOnlineTracks(remote.tempList),
    userList: (remote.userList ?? [])
      .filter((u) => Boolean(u?.id))
      .map((u) => ({ ...u, list: filterRemoteOnlineTracks(u.list) })),
  }

  const localCanon = canonicalOnlineListsJSON(localOnline)
  const remoteCanon = canonicalOnlineListsJSON(remoteOnline)

  // Case 1: First sync (no base) -> pure additive union (never discard either side's playlists/tracks)
  if (!base || !base.canonical) {
    const unionLists = mergeListsAdditive(local, remote)
    const nextTombstones = pruneTombstonesForLiveLists(remoteTombstones, stripLocalTracksForUpload(unionLists))
    return { lists: unionLists, tombstones: nextTombstones }
  }

  const localUnchanged = localCanon === base.canonical
  const remoteUnchanged = remoteCanon === base.canonical

  // Case 2: Both unchanged -> exact no-op
  if (localUnchanged && remoteUnchanged) {
    return {
      lists: attachDeviceLocalTracks(localOnline, local),
      tombstones: remoteTombstones,
    }
  }

  // Case 3: Only local changed (remote unchanged since last sync) -> local is authoritative!
  if (remoteUnchanged && !localUnchanged) {
    const nextTombstones = normalizeWebDAVTombstones(remoteTombstones)
    const localDefaultIds = new Set(localOnline.defaultList.map((t) => t.id))
    const localLoveIds = new Set(localOnline.loveList.map((t) => t.id))
    const localUserById = new Map(localOnline.userList.map((u) => [u.id, u]))

    for (const id of base.defaultIds) {
      if (!localDefaultIds.has(id)) {
        nextTombstones.tracks.default ??= {}
        nextTombstones.tracks.default[id] = now
      }
    }
    for (const id of base.loveIds) {
      if (!localLoveIds.has(id)) {
        nextTombstones.tracks.love ??= {}
        nextTombstones.tracks.love[id] = now
      }
    }
    for (const basePl of base.userLists) {
      const curPl = localUserById.get(basePl.id)
      if (!curPl) {
        nextTombstones.playlists[basePl.id] = now
      } else {
        const curTrackIds = new Set(curPl.list.map((t) => t.id))
        for (const tid of basePl.trackIds) {
          if (!curTrackIds.has(tid)) {
            nextTombstones.tracks[basePl.id] ??= {}
            nextTombstones.tracks[basePl.id][tid] = now
          }
        }
      }
    }

    const pruned = pruneTombstonesForLiveLists(nextTombstones, localOnline)
    return {
      lists: attachDeviceLocalTracks(localOnline, local),
      tombstones: pruned,
    }
  }

  // Case 4: Remote changed (either local unchanged, or concurrent edits on both sides)
  const nextTombstones = normalizeWebDAVTombstones(remoteTombstones)
  const defaultList = mergeTrackArrayThreeWay(
    'default',
    base.defaultIds,
    localOnline.defaultList,
    remoteOnline.defaultList,
    remoteTombstones,
    nextTombstones,
    localLookup,
    now
  )
  const loveList = mergeTrackArrayThreeWay(
    'love',
    base.loveIds,
    localOnline.loveList,
    remoteOnline.loveList,
    remoteTombstones,
    nextTombstones,
    localLookup,
    now
  )

  const baseUserById = new Map(base.userLists.map((u) => [u.id, u]))
  const localUserById = new Map(localOnline.userList.map((u) => [u.id, u]))
  const localUserByName = new Map<string, LX.List.UserListInfoFull>()
  for (const u of localOnline.userList) {
    const trimmed = String(u.name ?? '').trim()
    if (trimmed && !localUserByName.has(trimmed)) localUserByName.set(trimmed, u)
  }

  const matchedLocalIds = new Set<string>()
  const mergedUserList: LX.List.UserListInfoFull[] = []

  for (const remotePl of remoteOnline.userList) {
    const trimmedName = String(remotePl.name ?? '').trim()
    const localPl =
      localUserById.get(remotePl.id) ??
      (trimmedName ? localUserByName.get(trimmedName) : undefined)
    const basePl = baseUserById.get(remotePl.id) ?? (localPl ? baseUserById.get(localPl.id) : undefined)

    if (localPl) {
      matchedLocalIds.add(localPl.id)
      const mergedTracks = mergeTrackArrayThreeWay(
        remotePl.id,
        basePl?.trackIds ?? [],
        localPl.list,
        remotePl.list,
        remoteTombstones,
        nextTombstones,
        localLookup,
        now
      )
      const useLocalName =
        Boolean(basePl) && remotePl.name === basePl!.name && localPl.name !== basePl!.name
      mergedUserList.push({
        ...remotePl,
        name: useLocalName ? localPl.name : remotePl.name,
        source: remotePl.source ?? localPl.source,
        sourceListId: remotePl.sourceListId ?? localPl.sourceListId,
        list: mergedTracks,
      })
    } else if (basePl) {
      // Existed in base, deleted locally -> honor deletion unless remote added brand-new songs to it
      const baseTrackSet = new Set(basePl.trackIds)
      const remoteNewTracks = remotePl.list.filter((t) => !baseTrackSet.has(t.id))
      if (remoteNewTracks.length > 0) {
        mergedUserList.push({
          ...remotePl,
          list: remoteNewTracks.map((t) => enrichTrackWithLocalMeta(t, localLookup)),
        })
      } else {
        nextTombstones.playlists[remotePl.id] = Math.max(nextTombstones.playlists[remotePl.id] ?? 0, now)
      }
    } else {
      // Brand new playlist created on remote -> keep additively
      mergedUserList.push({
        ...remotePl,
        list: remotePl.list.map((t) => enrichTrackWithLocalMeta(t, localLookup)),
      })
    }
  }

  for (const localPl of localOnline.userList) {
    if (matchedLocalIds.has(localPl.id)) continue
    const basePl = baseUserById.get(localPl.id)
    const deletedOnRemote = Boolean(remoteTombstones.playlists[localPl.id])

    if (basePl && deletedOnRemote) {
      // Deleted on remote (confirmed by tombstone) -> honor deletion unless local added brand-new songs
      const baseTrackSet = new Set(basePl.trackIds)
      const localNewTracks = localPl.list.filter((t) => !baseTrackSet.has(t.id))
      if (localNewTracks.length > 0) {
        mergedUserList.push({ ...localPl, list: localNewTracks })
      }
    } else {
      // Either newly created locally, or remote came from an older client without tombstones -> keep additively
      mergedUserList.push({ ...localPl, list: [...localPl.list] })
    }
  }

  const onlineResult: LX.List.ListDataFull = {
    defaultList,
    loveList,
    tempList: mergeTrackListAdditive(local.tempList, remoteOnline.tempList, localLookup),
    userList: mergedUserList,
  }
  const finalTombstones = pruneTombstonesForLiveLists(nextTombstones, onlineResult)

  return {
    lists: attachDeviceLocalTracks(onlineResult, local),
    tombstones: finalTombstones,
  }
}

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

  const localLookup = buildLocalTrackLookup(local)
  const defaultList = mergeTrackListAdditive(filterRemoteOnlineTracks(remote.defaultList), local.defaultList, localLookup)
  const loveList = mergeTrackListAdditive(filterRemoteOnlineTracks(remote.loveList), local.loveList, localLookup)
  const tempList = mergeTrackListAdditive(local.tempList, filterRemoteOnlineTracks(remote.tempList), localLookup)

  const mergedUserList: LX.List.UserListInfoFull[] = (remote.userList ?? [])
    .filter((u) => Boolean(u?.id))
    .map((u) => ({
      ...u,
      list: filterRemoteOnlineTracks(u.list).map((t) => enrichTrackWithLocalMeta(t, localLookup)),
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
      target.list = mergeTrackListAdditive(target.list, localList.list, localLookup)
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
