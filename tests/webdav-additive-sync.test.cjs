const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')

const makeSong = (id, source = 'tx') => ({
  id: `${source}_${id}`,
  source,
  name: `歌曲 ${id}`,
  singer: `歌手 ${id}`,
  interval: '03:20',
  meta: { songId: id, albumName: '专辑', qualitys: [], _qualitys: {} },
})

test('mobile mergeListsAdditive unions tracks, merges same-name playlists, keeps remote-only playlists and preserves local audio', () => {
  const mergeMod = loadModules()('src/core/sync/webdavMerge.ts')

  const local = {
    defaultList: [makeSong('1'), { id: 'local_a', source: 'local', name: '本地音频', singer: '本地', interval: '02:00', meta: { filePath: '/a.mp3' } }],
    loveList: [makeSong('love_local')],
    tempList: [makeSong('temp_1')],
    userList: [
      { id: 'pl_local_1', name: '华语精选', locationUpdateTime: null, list: [makeSong('p1')] },
      { id: 'pl_local_only', name: '手机独有歌单', locationUpdateTime: null, list: [makeSong('p_only')] },
    ],
  }
  const remote = {
    defaultList: [makeSong('1'), makeSong('2')],
    loveList: [makeSong('love_remote')],
    tempList: [],
    userList: [
      { id: 'pl_desktop_same_name', name: '华语精选', locationUpdateTime: null, list: [makeSong('p1'), makeSong('p2')] },
      { id: 'pl_desktop_only', name: '电脑独有歌单', locationUpdateTime: null, list: [makeSong('d1')] },
    ],
  }

  const merged = mergeMod.mergeListsAdditive(local, remote)
  // Remote online tracks come first as canonical base order; local-only tracks & device-local audio append cleanly
  assert.deepEqual([...merged.defaultList.map((t) => t.id)], ['tx_1', 'tx_2', 'local_a'])
  assert.deepEqual([...merged.loveList.map((t) => t.id)], ['tx_love_remote', 'tx_love_local'])
  assert.equal(merged.userList.length, 3)

  const chinese = merged.userList.find((l) => l.name === '华语精选')
  assert.deepEqual([...chinese.list.map((t) => t.id)], ['tx_p1', 'tx_p2'])
  assert.ok(merged.userList.some((l) => l.name === '手机独有歌单'))
  assert.ok(merged.userList.some((l) => l.name === '电脑独有歌单'))

  // Upload projection strips device-local audio tracks while keeping online tracks intact
  const forUpload = mergeMod.stripLocalTracksForUpload(merged)
  assert.deepEqual([...forUpload.defaultList.map((t) => t.id)], ['tx_1', 'tx_2'])

  // Idempotent on second merge
  const mergedAgain = mergeMod.mergeListsAdditive(merged, remote)
  assert.equal(mergeMod.canonicalOnlineListsJSON(mergedAgain), mergeMod.canonicalOnlineListsJSON(merged))
})

test('mobile listeningStats + webdavSync merge desktop and mobile playlists & listening archive additively without double counting', async () => {
  const storageMap = new Map()
  const remoteFiles = new Map()
  let uploadCount = 0
  let listeningUploadCount = 0

  // Pre-seed mobile local listening stats: 2026-12-14 Eason 300s
  storageMap.set('@flow_listening_stats_v1', {
    '2026-12-14': {
      seconds: 300,
      tracks: {
        'track:tx_eason': { name: '富士山下', singer: '陈奕迅', seconds: 300, source: 'tx', plays: 2 },
      },
    },
  })
  storageMap.set('@flow_listening_device_id_v1', 'mobile-test-1')

  // Pre-seed desktop cloud playlists.json (with desktop dislike rules!) and listening_archive.json
  remoteFiles.set('/LX_Music/playlists.json', JSON.stringify({
    version: '2',
    lastModified: 1700001000000,
    dislike: 'skip_me@artist',
    data: {
      defaultList: [makeSong('desk_1')],
      loveList: [makeSong('desk_love')],
      userList: [{ id: 'pl_d', name: '电脑歌单', locationUpdateTime: null, list: [makeSong('d_song')] }],
    },
  }))
  remoteFiles.set('/LX_Music/listening_archive.json', JSON.stringify({
    version: 1,
    lastModified: 1700001000000,
    devices: {
      'desktop-pc-1': {
        deviceId: 'desktop-pc-1',
        platform: 'desktop',
        updatedAt: 1700001000000,
        days: {
          '2026-12-13': {
            seconds: 600,
            tracks: {
              'wy:wy_jay': { id: 'wy_jay', source: 'wy', name: '晴天', singer: '周杰伦', seconds: 600, plays: 3, completed: 2, skipped: 0 },
            },
          },
          '2026-12-14': {
            seconds: 420,
            tracks: {
              'tx:tx_eason': { id: 'tx_eason', source: 'tx', name: '富士山下', singer: '陈奕迅', seconds: 420, plays: 2, completed: 2, skipped: 0 },
            },
          },
        },
      },
    },
  }))

  let localLists = {
    defaultList: [makeSong('mob_1')],
    loveList: [makeSong('mob_love')],
    tempList: [],
    userList: [{ id: 'pl_m', name: '手机歌单', locationUpdateTime: null, list: [makeSong('m_song')] }],
  }
  let localPlayHistory = []
  const settingState = {
    setting: {
      'sync.webdav.enable': true,
      'sync.webdav.syncLists': true,
      'sync.webdav.url': 'https://dav.jianguoyun.com/dav/',
      'sync.webdav.path': '/LX_Music/',
      'sync.webdav.lastSyncTimeLists': 0,
    },
  }
  const downloadState = { tasks: [] }

  const storageMock = {
    getData: async (k) => (storageMap.has(k) ? JSON.parse(JSON.stringify(storageMap.get(k))) : null),
    saveDataAtomic: async (entries) => {
      for (const [k, v] of entries) storageMap.set(k, JSON.parse(JSON.stringify(v)))
    },
  }
  const appEvents = { playHistoryUpdated: () => {}, download_list_changed: () => {} }
  const globals = {
    global: {
      state_event: { on: () => {} },
      app_event: { on: () => {}, ...appEvents },
    },
    setInterval: () => 1,
  }

  const listeningStats = loadModules(
    {
      'react-native': { AppState: { addEventListener() {} } },
      'react-native-background-timer': { setInterval: () => 1 },
      '@/store/player/state': { isPlay: false, playRate: 1, musicInfo: { id: '' } },
      '@/plugins/player': { getPosition: async () => 0 },
      '@/plugins/storage': storageMock,
    },
    globals
  )('src/core/player/listeningStats.ts')

  const archiveMod = loadModules()('src/core/player/listeningArchive.ts')
  const webdavMerge = loadModules()('src/core/sync/webdavMerge.ts')

  const toasts = []
  const webdavSync = loadModules(
    {
      '@/utils/webdav': {
        downloadFile: async (p) => (remoteFiles.has(p) ? remoteFiles.get(p) : null),
        uploadFile: async (p, content) => {
          if (p.endsWith('listening_archive.json')) listeningUploadCount++
          else uploadCount++
          remoteFiles.set(p, content)
        },
      },
      '@/core/list': {
        overwriteListFull: async (next) => {
          localLists = JSON.parse(JSON.stringify(next))
        },
      },
      './syncHelpers': {
        filterSensitiveSettingsForSync: (s) => s,
        getAllDataForSync: async () => ({
          lists: JSON.parse(JSON.stringify(localLists)),
          playHistory: [...localPlayHistory],
          downloadTasks: [],
          settings: {},
          userApis: { list: [], scripts: {} },
        }),
      },
      '@/utils/tools': {
        confirmDialog: async () => {
          throw new Error('First sync must merge additively without prompting overwrite dialog')
        },
        toast: (msg) => toasts.push(msg),
      },
      '@/core/common': {
        updateSetting: (patch) => Object.assign(settingState.setting, patch),
      },
      '@/store/setting/state': settingState,
      '@/utils/log': { log: { info: () => {}, warn: () => {}, error: () => {} } },
      '@/utils/common': { debounce: (fn) => fn },
      './opQueue': { clearOperationQueue: async () => {}, loadOperationQueue: async () => {} },
      '@/core/userApi.ts': { overwriteUserApis: async () => {} },
      '@/utils/data': {
        getPlayHistory: async () => [...localPlayHistory],
        savePlayHistory: async (h) => { localPlayHistory = [...h] },
      },
      '@/utils/data/download': {
        normalizeDownloadTasksForSync: (t) => t,
        normalizeRemoteSyncedDownloadTasks: (t) => t,
        saveDownloadTasks: async () => {},
      },
      '@/store/download/state': downloadState,
      '@/core/player/listeningStats': listeningStats,
      './webdavMerge': webdavMerge,
    },
    globals
  )('src/core/sync/webdavSync.ts')

  // 1. Trigger sync (even on first sync with lastSyncTimeLists = 0 -> NO overwrite prompt, pure additive merge!)
  await webdavSync.triggerWebDAVSync(true)

  // Verify playlists merged additively on mobile AND uploaded to cloud with desktop dislike preserved!
  assert.deepEqual(localLists.defaultList.map((t) => t.id).sort(), ['tx_desk_1', 'tx_mob_1'])
  assert.deepEqual(localLists.loveList.map((t) => t.id).sort(), ['tx_desk_love', 'tx_mob_love'])
  assert.equal(localLists.userList.length, 2)

  const uploadedPlaylists = JSON.parse(remoteFiles.get('/LX_Music/playlists.json'))
  assert.equal(uploadedPlaylists.dislike, 'skip_me@artist')
  assert.equal(uploadedPlaylists.data.userList.length, 2)

  // Verify listening archive combined desktop (600 + 420 = 1020s) + mobile (300s) = 1320s
  const summary1 = archiveMod.buildListeningArchive(
    listeningStats.getListeningStats(),
    'month',
    new Date(2026, 11, 14, 18, 0, 0)
  )
  assert.equal(summary1.totalSeconds, 1320)
  assert.equal(summary1.activeDays, 2)
  assert.equal(summary1.longestStreak, 2)
  assert.equal(summary1.topTracks.find((t) => t.id === 'tx_eason').seconds, 720)

  // Verify cloud listening_archive.json keeps BOTH devices
  const cloudListening = JSON.parse(remoteFiles.get('/LX_Music/listening_archive.json'))
  assert.equal(Object.keys(cloudListening.devices).length, 2)
  assert.ok(cloudListening.devices['desktop-pc-1'])
  assert.ok(cloudListening.devices['mobile-test-1'])

  // 2. Sync 4 more times -> ZERO extra uploads and ZERO double-counting inflation!
  const prevUploads = uploadCount
  const prevListeningUploads = listeningUploadCount
  for (let i = 0; i < 4; i++) {
    await webdavSync.triggerWebDAVSync(true)
  }
  assert.equal(uploadCount, prevUploads)
  assert.equal(listeningUploadCount, prevListeningUploads)

  const summaryAfter = archiveMod.buildListeningArchive(
    listeningStats.getListeningStats(),
    'month',
    new Date(2026, 11, 14, 18, 0, 0)
  )
  assert.equal(summaryAfter.totalSeconds, 1320)
  assert.equal(summaryAfter.topTracks.find((t) => t.id === 'tx_eason').seconds, 720)
})
