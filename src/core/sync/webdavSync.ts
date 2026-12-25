import * as webdav from '@/utils/webdav'
import { overwriteListFull } from '@/core/list'
import { filterSensitiveSettingsForSync, getAllDataForSync } from './syncHelpers'
import { confirmDialog, toast } from '@/utils/tools'
import { updateSetting } from '@/core/common'
import settingState from '@/store/setting/state'
import { log } from '@/utils/log'
import { debounce } from '@/utils/common'
import { clearOperationQueue, loadOperationQueue } from './opQueue'
import { overwriteUserApis } from '@/core/userApi.ts'
import { getPlayHistory, savePlayHistory } from '@/utils/data'
import { getData, saveData } from '@/plugins/storage'
import {
  normalizeDownloadTasksForSync,
  normalizeRemoteSyncedDownloadTasks,
  saveDownloadTasks,
} from '@/utils/data/download'
import downloadState from '@/store/download/state'
import {
  applyMergedListeningArchive,
  exportListeningArchiveForSync,
  onListeningFlushed,
} from '@/core/player/listeningStats'
import {
  buildWebDAVListsBase,
  canonicalListeningArchiveJSON,
  canonicalOnlineListsJSON,
  canonicalTombstonesJSON,
  hasAnyTombstones,
  mergeListeningArchives,
  mergeListsAdditive,
  mergeListsWithBase,
  normalizeListeningArchiveFile,
  normalizeWebDAVListsBase,
  normalizeWebDAVTombstones,
  stripLocalTracksForUpload,
  type SyncedListeningArchiveFile,
  type WebDAVListsBase,
  type WebDAVTombstones,
} from './webdavMerge'

const WEBDAV_BASE_STORAGE_KEY = '@flow_webdav_lists_base_v1'

let listsChanged = false
let isSyncing = false
let isApplyingRemote = false
let pendingResync = false
let cachedListsBase: WebDAVListsBase | null | undefined

interface ListsSyncFile {
  version?: string
  lastModified: number
  data: LX.List.ListDataFull
  dislike?: string
  tombstones?: WebDAVTombstones
  playHistory?: LX.Player.PlayHistoryItem[]
  downloadTasks?: LX.Download.DownloadTask[]
}

interface ListsSyncExtraData {
  playHistory: LX.Player.PlayHistoryItem[]
  downloadTasks: LX.Download.DownloadTask[]
  dislike?: string
  tombstones?: WebDAVTombstones
}

async function loadSavedListsBase(): Promise<WebDAVListsBase | null> {
  if (cachedListsBase !== undefined) return cachedListsBase
  try {
    const raw = await getData<WebDAVListsBase>(WEBDAV_BASE_STORAGE_KEY)
    cachedListsBase = normalizeWebDAVListsBase(raw)
  } catch {
    cachedListsBase = null
  }
  return cachedListsBase
}

async function persistListsBase(lists: LX.List.ListDataFull): Promise<void> {
  const next = buildWebDAVListsBase(lists)
  cachedListsBase = next
  try {
    await saveData(WEBDAV_BASE_STORAGE_KEY, next)
  } catch (error: any) {
    log.warn(`[WebDAV Sync] Failed to persist sync base: ${error?.message ?? error}`)
  }
}

/**
 * Upgrade bootstrap: for users upgrading from <= v1.0.6 who already synced via WebDAV
 * (`lastSyncTimeLists > 0`) but don't yet have `@flow_webdav_lists_base_v1` persisted,
 * snapshot the current local lists right after startup load (before any user edit) so their
 * very first playlist deletion or track reorder after upgrading takes effect immediately
 * without resurrecting once. Brand-new/unsynced devices (`lastSyncTimeLists === 0`) stay
 * baseless so their first sync still performs a safe additive union.
 */
export async function ensureWebDAVSyncBaseInitialized(): Promise<boolean> {
  if (!settingState.setting['sync.webdav.enable']) return false
  const lastSync = Number(settingState.setting['sync.webdav.lastSyncTimeLists'] ?? 0)
  if (!Number.isFinite(lastSync) || lastSync <= 0) return false
  const existing = await loadSavedListsBase()
  if (existing) return false
  try {
    const { lists } = await getAllDataForSync()
    await persistListsBase(lists)
    return true
  } catch (error: any) {
    log.warn(`[WebDAV Sync] Failed to bootstrap sync base: ${error?.message ?? error}`)
    return false
  }
}

// 初始化时加载操作队列
void loadOperationQueue()

const debouncedSync = debounce(() => {
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.syncLists']) return
  if (listsChanged) {
    void triggerWebDAVSync(false).finally(() => {
      listsChanged = false
    })
  }
}, 3000)

const debouncedListeningSync = debounce(() => {
  if (
    isSyncing ||
    !settingState.setting['sync.webdav.enable'] ||
    !settingState.setting['sync.webdav.syncLists'] ||
    !settingState.setting['sync.webdav.url']
  ) {
    return
  }
  isSyncing = true
  void syncListeningArchiveViaWebDAV()
    .catch((error: any) => {
      log.warn(`[WebDAV Listening AutoSync] Failed: ${error?.message ?? error}`)
    })
    .finally(() => {
      isSyncing = false
    })
}, 120000)

if (typeof onListeningFlushed === 'function') {
  onListeningFlushed(() => {
    if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.syncLists']) return
    debouncedListeningSync()
  })
}

export const markListsChanged = () => {
  if (isApplyingRemote || !settingState.setting['sync.webdav.enable']) return
  listsChanged = true
  if (isSyncing) {
    pendingResync = true
    return
  }
  debouncedSync()
}

function getCleanSyncDir(): string {
  const path = settingState.setting['sync.webdav.path'] || '/LX_Music/'
  const trimmed = path.replace(/^\/|\/$/g, '')
  return trimmed ? `/${trimmed}` : ''
}

function getRemoteListsFilePath(): string {
  return `${getCleanSyncDir()}/playlists.json`
}

function getRemoteListeningFilePath(): string {
  return `${getCleanSyncDir()}/listening_archive.json`
}

function getRemoteSettingsFilePath(): string {
  return `${getCleanSyncDir()}/settings.json`
}

function getRemoteUserApisFilePath(): string {
  return `${getCleanSyncDir()}/user_apis.json`
}

async function uploadUserApis(path: string): Promise<number> {
  const timestamp = Date.now()
  const { userApis } = await getAllDataForSync()
  const dataObject = {
    version: '2',
    lastModified: timestamp,
    data: userApis,
  }
  await webdav.uploadFile(path, JSON.stringify(dataObject))
  return timestamp
}

async function uploadLists(
  path: string,
  listsData: LX.List.ListDataFull,
  extraData?: ListsSyncExtraData,
  minTimestamp = 0
): Promise<number> {
  const timestamp = Math.max(Date.now(), minTimestamp + 1)
  const resolvedExtra: ListsSyncExtraData = extraData ?? {
    playHistory: await getPlayHistory(),
    downloadTasks: normalizeDownloadTasksForSync(downloadState.tasks),
  }
  const dataObject: Record<string, any> = {
    version: '2',
    lastModified: timestamp,
    data: stripLocalTracksForUpload(listsData),
    playHistory: resolvedExtra.playHistory,
    downloadTasks: resolvedExtra.downloadTasks,
  }
  if (typeof resolvedExtra.dislike === 'string') {
    dataObject.dislike = resolvedExtra.dislike
  }
  if (hasAnyTombstones(resolvedExtra.tombstones)) {
    dataObject.tombstones = normalizeWebDAVTombstones(resolvedExtra.tombstones)
  }
  await webdav.uploadFile(path, JSON.stringify(dataObject))
  updateSetting({ 'sync.webdav.lastSyncTimeLists': timestamp })
  return timestamp
}

const normalizeRemoteListsData = (remoteData: ListsSyncFile | any): ListsSyncFile => ({
  ...remoteData,
  data: remoteData?.data ?? { defaultList: [], loveList: [], tempList: [], userList: [] },
  lastModified: Number(remoteData?.lastModified) || 0,
  dislike: typeof remoteData?.dislike === 'string' ? remoteData.dislike : undefined,
  tombstones: remoteData?.tombstones ? normalizeWebDAVTombstones(remoteData.tombstones) : undefined,
  playHistory: Array.isArray(remoteData?.playHistory) ? remoteData.playHistory : undefined,
  downloadTasks: Array.isArray(remoteData?.downloadTasks) ? remoteData.downloadTasks : undefined,
})

const mergePlayHistory = (
  localHistory: LX.Player.PlayHistoryItem[],
  remoteHistory?: LX.Player.PlayHistoryItem[]
) => {
  const historyMap = new Map<string, LX.Player.PlayHistoryItem>()
  for (const item of remoteHistory ?? []) {
    if (item?.id) historyMap.set(item.id, item)
  }
  for (const item of localHistory ?? []) {
    if (item?.id) historyMap.set(item.id, item)
  }
  return [...historyMap.values()]
    .sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0))
    .slice(0, 5000)
}

const mergeDownloadTasks = (
  localTasks: LX.Download.DownloadTask[],
  remoteTasks?: LX.Download.DownloadTask[]
) => {
  const taskMap = new Map<string, LX.Download.DownloadTask>()
  for (const task of remoteTasks ?? []) {
    if (task?.id) taskMap.set(task.id, task)
  }
  for (const task of localTasks ?? []) {
    if (task?.id) taskMap.set(task.id, task)
  }
  return normalizeDownloadTasksForSync([...taskMap.values()].sort((a, b) => b.createdAt - a.createdAt))
}

const mergeDownloadTasksForLocal = (
  localTasks: LX.Download.DownloadTask[],
  remoteTasks?: LX.Download.DownloadTask[]
) => {
  const taskMap = new Map<string, LX.Download.DownloadTask>()
  for (const task of normalizeRemoteSyncedDownloadTasks(remoteTasks ?? [])) {
    if (task?.id) taskMap.set(task.id, task)
  }
  for (const task of localTasks ?? []) {
    if (task?.id) taskMap.set(task.id, task)
  }
  return [...taskMap.values()].sort((a, b) => b.createdAt - a.createdAt)
}

const getRemoteDownloadTasksForLocal = (remoteTasks: LX.Download.DownloadTask[]) => {
  const localTaskMap = new Map(downloadState.tasks.map((task) => [task.id, task]))
  return normalizeRemoteSyncedDownloadTasks(remoteTasks)
    .map((task) => {
      const localTask = localTaskMap.get(task.id)
      if (!localTask) return task
      return {
        ...task,
        status: localTask.status,
        errorMsg: localTask.errorMsg,
        progress: localTask.progress,
        metadataStatus: localTask.metadataStatus,
        isRemoteSynced: localTask.isRemoteSynced,
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt)
}

async function applySyncedExtraData(remoteData: ListsSyncFile) {
  if (Array.isArray(remoteData.playHistory)) {
    await savePlayHistory(remoteData.playHistory)
    global.app_event.playHistoryUpdated()
  }
  if (Array.isArray(remoteData.downloadTasks)) {
    const tasks = getRemoteDownloadTasksForLocal(remoteData.downloadTasks)
    downloadState.tasks = tasks
    await saveDownloadTasks(tasks)
    global.app_event.download_list_changed()
  }
}

/**
 * Additive CRDT sync for listening_archive.json shared between desktop and mobile.
 * Always accumulates across devices without overwriting or double counting.
 */
export async function syncListeningArchiveViaWebDAV(): Promise<'uploaded' | 'downloaded' | 'merged' | 'up_to_date'> {
  const remoteListeningPath = getRemoteListeningFilePath()
  const localArchive = await exportListeningArchiveForSync()
  let remoteArchive: SyncedListeningArchiveFile | null = null

  try {
    const remoteRaw = await webdav.downloadFile(remoteListeningPath)
    if (remoteRaw) {
      remoteArchive = normalizeListeningArchiveFile(JSON.parse(remoteRaw))
    }
  } catch (error: any) {
    log.warn(`[WebDAV Listening Sync] Failed to parse remote listening_archive.json, rebuilding cleanly: ${error?.message ?? error}`)
    remoteArchive = null
  }

  const merged = mergeListeningArchives(localArchive, remoteArchive)
  const localCanon = canonicalListeningArchiveJSON(localArchive)
  const mergedCanon = canonicalListeningArchiveJSON(merged)
  const remoteCanon = remoteArchive ? canonicalListeningArchiveJSON(remoteArchive) : ''
  const hasAnyData = Object.keys(merged.devices).length > 0

  let appliedLocal = false
  let uploadedRemote = false

  if (mergedCanon !== localCanon) {
    await applyMergedListeningArchive(merged)
    appliedLocal = true
  }

  if (hasAnyData && (!remoteArchive || mergedCanon !== remoteCanon)) {
    const nextModified = Math.max(Date.now(), (remoteArchive?.lastModified ?? 0) + 1)
    const payload: SyncedListeningArchiveFile = {
      ...merged,
      version: 1,
      lastModified: nextModified,
    }
    await webdav.uploadFile(remoteListeningPath, JSON.stringify(payload))
    uploadedRemote = true
  }

  if (appliedLocal && uploadedRemote) return 'merged'
  if (uploadedRemote) return 'uploaded'
  if (appliedLocal) return 'downloaded'
  return 'up_to_date'
}

async function uploadSettings(path: string): Promise<number> {
  const timestamp = Date.now()
  const { settings } = await getAllDataForSync()
  const dataObject = {
    version: '2',
    lastModified: timestamp,
    data: settings,
  }
  await webdav.uploadFile(path, JSON.stringify(dataObject))
  return timestamp
}

export async function manualUploadSettingsAndApis() {
  if (isSyncing) {
    toast('正在同步中，请稍后...')
    return
  }
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.url']) {
    toast('请先启用并配置 WebDAV 同步')
    return
  }

  const confirm = await confirmDialog({
    title: '确认上传',
    message: '这将使用本地的“设置”和“自定义音源”完全覆盖云端的数据，此操作不可逆，确定要继续吗？',
    confirmButtonText: '上传',
  })
  if (!confirm) return

  isSyncing = true
  toast('开始上传...')
  try {
    const remoteSettingsPath = getRemoteSettingsFilePath()
    const remoteUserApisPath = getRemoteUserApisFilePath()

    await uploadSettings(remoteSettingsPath)
    await uploadUserApis(remoteUserApisPath)

    toast('上传成功！')
  } catch (error: any) {
    log.error(`[WebDAV Manual Upload] Failed: ${error.stack ?? error.message}`)
    toast(`上传失败: ${error.message}`, 'long')
  } finally {
    isSyncing = false
    if (pendingResync) {
      pendingResync = false
      listsChanged = true
      debouncedSync()
    }
  }
}

export async function manualDownloadSettingsAndApis() {
  if (isSyncing) {
    toast('正在同步中，请稍后...')
    return
  }
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.url']) {
    toast('请先启用并配置 WebDAV 同步')
    return
  }

  const confirm = await confirmDialog({
    title: '确认下载',
    message: '这将使用云端的“设置”和“自定义音源”完全覆盖本地的数据，此操作不可逆，确定要继续吗？',
    confirmButtonText: '下载',
  })
  if (!confirm) return

  isSyncing = true
  toast('开始下载...')
  try {
    const remoteSettingsPath = getRemoteSettingsFilePath()
    const remoteUserApisPath = getRemoteUserApisFilePath()

    const remoteSettingsContent = await webdav.downloadFile(remoteSettingsPath)
    if (remoteSettingsContent) {
      const remoteSettingsData = JSON.parse(remoteSettingsContent)
      updateSetting(filterSensitiveSettingsForSync(remoteSettingsData.data))
    } else {
      toast('云端未找到设置文件，跳过设置同步')
    }

    const remoteUserApisContent = await webdav.downloadFile(remoteUserApisPath)
    if (remoteUserApisContent) {
      const remoteApisData = JSON.parse(remoteUserApisContent)
      await overwriteUserApis(remoteApisData.data)
    } else {
      toast('云端未找到自定义音源文件，跳过音源同步')
    }

    toast('下载同步完成！')
  } catch (error: any) {
    log.error(`[WebDAV Manual Download] Failed: ${error.stack ?? error.message}`)
    toast(`下载失败: ${error.message}`, 'long')
  } finally {
    isSyncing = false
    if (pendingResync) {
      pendingResync = false
      listsChanged = true
      debouncedSync()
    }
  }
}

export async function manualUploadLists() {
  if (isSyncing) {
    toast('正在同步中，请稍后...')
    return
  }
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.url']) {
    toast('请先启用并配置 WebDAV 同步')
    return
  }

  const confirm = await confirmDialog({
    title: '确认覆盖上传歌单',
    message: '这将使用本机歌单覆盖云端歌单（如需保留两端歌曲请改用“立即双向合并同步”）。听歌档案仍会安全叠加同步，确定继续吗？',
    confirmButtonText: '覆盖上传',
  })
  if (!confirm) return

  isSyncing = true
  toast('开始上传歌单...')
  try {
    const remoteListsPath = getRemoteListsFilePath()
    let preservedDislike: string | undefined
    let prevRemoteModified = 0
    try {
      const remoteRaw = await webdav.downloadFile(remoteListsPath)
      if (remoteRaw) {
        const parsed = normalizeRemoteListsData(JSON.parse(remoteRaw))
        preservedDislike = parsed.dislike
        prevRemoteModified = parsed.lastModified
      }
    } catch {
      // ignore unreadable remote during force upload
    }
    const { lists, playHistory, downloadTasks } = await getAllDataForSync()
    await uploadLists(
      remoteListsPath,
      lists,
      { playHistory, downloadTasks, dislike: preservedDislike },
      prevRemoteModified
    )
    await persistListsBase(lists)
    await syncListeningArchiveViaWebDAV()
    await clearOperationQueue()
    toast('歌单上传与听歌档案同步完成！')
  } catch (error: any) {
    log.error(`[WebDAV Manual Upload Lists] Failed: ${error.stack ?? error.message}`)
    toast(`上传失败: ${error.message}`, 'long')
  } finally {
    isSyncing = false
    if (pendingResync) {
      pendingResync = false
      listsChanged = true
      debouncedSync()
    }
  }
}

export async function manualDownloadLists() {
  if (isSyncing) {
    toast('正在同步中，请稍后...')
    return
  }
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.url']) {
    toast('请先启用并配置 WebDAV 同步')
    return
  }

  const confirm = await confirmDialog({
    title: '确认覆盖下载歌单',
    message: '这将使用云端歌单覆盖本机歌单（如需保留两端歌曲请改用“立即双向合并同步”）。听歌档案仍会安全叠加同步，确定继续吗？',
    confirmButtonText: '覆盖下载',
  })
  if (!confirm) return

  isSyncing = true
  toast('开始下载歌单...')
  try {
    const remoteListsPath = getRemoteListsFilePath()
    const remoteListsContent = await webdav.downloadFile(remoteListsPath)
    if (remoteListsContent) {
      const remoteData = normalizeRemoteListsData(JSON.parse(remoteListsContent))
      const { lists: currentLocalLists } = await getAllDataForSync()
      const localOnlyLists: LX.List.ListDataFull = {
        defaultList: (currentLocalLists.defaultList ?? []).filter((t) => t?.source === 'local'),
        loveList: (currentLocalLists.loveList ?? []).filter((t) => t?.source === 'local'),
        tempList: currentLocalLists.tempList ?? [],
        userList: (currentLocalLists.userList ?? [])
          .map((u) => ({ ...u, list: (u.list ?? []).filter((t) => t?.source === 'local') }))
          .filter((u) => u.list.length > 0),
      }
      const nextLists = mergeListsAdditive(localOnlyLists, remoteData.data)
      isApplyingRemote = true
      try {
        await overwriteListFull(nextLists, true)
      } finally {
        isApplyingRemote = false
      }
      await persistListsBase(nextLists)
      await applySyncedExtraData(remoteData)
      await syncListeningArchiveViaWebDAV()
      await clearOperationQueue()
      updateSetting({ 'sync.webdav.lastSyncTimeLists': remoteData.lastModified || Date.now() })
      toast('歌单下载与听歌档案同步完成！')
    } else {
      await syncListeningArchiveViaWebDAV()
      toast('云端未找到歌单文件，已同步听歌档案')
    }
  } catch (error: any) {
    log.error(`[WebDAV Manual Download Lists] Failed: ${error.stack ?? error.message}`)
    toast(`下载失败: ${error.message}`, 'long')
  } finally {
    isSyncing = false
    if (pendingResync) {
      pendingResync = false
      listsChanged = true
      debouncedSync()
    }
  }
}

/**
 * Bi-directional additive merge sync for both playlists/tracks and listening archives.
 * Never overwrites or discards songs, playlists, play history, or listening stats from either side.
 */
export async function triggerWebDAVSync(isManual = false) {
  if (isSyncing) {
    if (isManual) toast('正在同步中，请稍后...')
    return
  }
  if (!settingState.setting['sync.webdav.enable'] || !settingState.setting['sync.webdav.url']) {
    if (isManual) toast('请先启用并配置 WebDAV 同步')
    return
  }

  isSyncing = true
  if (isManual) toast('正在双向叠加同步歌单与听歌档案...')

  const remoteListsPath = getRemoteListsFilePath()

  try {
    const { lists: localLists, playHistory: localHistory, downloadTasks: localDownloadTasks } =
      await getAllDataForSync()
    const remoteListsContent = await webdav.downloadFile(remoteListsPath)

    let listsAction: 'uploaded' | 'downloaded' | 'merged' | 'up_to_date' = 'up_to_date'

    if (remoteListsContent === null) {
      log.info('[WebDAV Sync] Remote lists not found. Uploading local state.')
      await uploadLists(remoteListsPath, localLists, {
        playHistory: localHistory,
        downloadTasks: localDownloadTasks,
      })
      await persistListsBase(localLists)
      listsAction = 'uploaded'
    } else {
      const remoteData = normalizeRemoteListsData(JSON.parse(remoteListsContent))
      const savedBase = await loadSavedListsBase()
      const { lists: mergedLists, tombstones: mergedTombstones } = mergeListsWithBase(
        localLists,
        remoteData.data,
        savedBase,
        remoteData.tombstones
      )
      const mergedHistory = mergePlayHistory(localHistory, remoteData.playHistory)
      const mergedTasksForSync = mergeDownloadTasks(downloadState.tasks, remoteData.downloadTasks)
      const mergedTasksForLocal = mergeDownloadTasksForLocal(downloadState.tasks, remoteData.downloadTasks)

      const localOnlineCanon = canonicalOnlineListsJSON(localLists)
      const remoteOnlineCanon = canonicalOnlineListsJSON(remoteData.data)
      const mergedOnlineCanon = canonicalOnlineListsJSON(mergedLists)
      const remoteTombstonesCanon = canonicalTombstonesJSON(remoteData.tombstones)
      const mergedTombstonesCanon = canonicalTombstonesJSON(mergedTombstones)

      const localHistoryJson = JSON.stringify(localHistory)
      const remoteHistoryJson = JSON.stringify(remoteData.playHistory ?? [])
      const mergedHistoryJson = JSON.stringify(mergedHistory)

      const localTasksSyncJson = JSON.stringify(localDownloadTasks)
      const remoteTasksSyncJson = JSON.stringify(normalizeDownloadTasksForSync(remoteData.downloadTasks ?? []))
      const mergedTasksSyncJson = JSON.stringify(mergedTasksForSync)

      const needApplyLocalLists = mergedOnlineCanon !== localOnlineCanon
      const needApplyLocalExtra =
        mergedHistoryJson !== localHistoryJson || mergedTasksSyncJson !== localTasksSyncJson
      const needUploadRemote =
        mergedOnlineCanon !== remoteOnlineCanon ||
        mergedTombstonesCanon !== remoteTombstonesCanon ||
        mergedHistoryJson !== remoteHistoryJson ||
        mergedTasksSyncJson !== remoteTasksSyncJson

      if (needApplyLocalLists) {
        isApplyingRemote = true
        try {
          await overwriteListFull(mergedLists, true)
        } finally {
          isApplyingRemote = false
        }
      }
      if (needApplyLocalExtra) {
        await savePlayHistory(mergedHistory)
        global.app_event.playHistoryUpdated()
        downloadState.tasks = mergedTasksForLocal
        await saveDownloadTasks(mergedTasksForLocal)
        global.app_event.download_list_changed()
      }

      if (needUploadRemote) {
        await uploadLists(
          remoteListsPath,
          mergedLists,
          {
            playHistory: mergedHistory,
            downloadTasks: mergedTasksForSync,
            dislike: remoteData.dislike,
            tombstones: mergedTombstones,
          },
          remoteData.lastModified
        )
      } else {
        updateSetting({ 'sync.webdav.lastSyncTimeLists': Math.max(remoteData.lastModified, Date.now()) })
      }

      await persistListsBase(mergedLists)

      const appliedLocal = needApplyLocalLists || needApplyLocalExtra
      if (appliedLocal && needUploadRemote) listsAction = 'merged'
      else if (needUploadRemote) listsAction = 'uploaded'
      else if (appliedLocal) listsAction = 'downloaded'
      else listsAction = 'up_to_date'
    }

    await clearOperationQueue()
    listsChanged = false
    const listeningAction = await syncListeningArchiveViaWebDAV()

    if (listeningAction !== 'up_to_date') {
      updateSetting({ 'sync.webdav.lastSyncTimeLists': Date.now() })
    }

    if (isManual) {
      if (listsAction === 'merged' || listeningAction === 'merged' || (listsAction !== 'up_to_date' && listeningAction !== 'up_to_date' && listsAction !== listeningAction)) {
        toast('双端叠加同步完成（歌单与听歌档案已合并）！')
      } else if (listsAction === 'uploaded' || listeningAction === 'uploaded') {
        toast('已上传最新歌单与听歌档案！')
      } else if (listsAction === 'downloaded' || listeningAction === 'downloaded') {
        toast('已同步云端歌单与听歌档案！')
      } else {
        toast('歌单与听歌档案已是最新，无需同步')
      }
    }
  } catch (error: any) {
    log.error(`[WebDAV Sync] Sync failed: ${error.stack ?? error.message}`)
    toast(`同步失败: ${error.message}`, 'long')
  } finally {
    isSyncing = false
    if (pendingResync) {
      pendingResync = false
      listsChanged = true
      debouncedSync()
    }
  }
}
