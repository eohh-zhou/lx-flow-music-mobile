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
    saveData: async (k, v) => {
      storageMap.set(k, JSON.parse(JSON.stringify(v)))
    },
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
      '@/core/data': undefined,
      '@/plugins/storage': storageMock,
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

test('mobile base-aware WebDAV sync preserves local playlist deletion, track reorder, re-collect, concurrent additions, and cover picUrl', async () => {
  const mergeMod = loadModules()('src/core/sync/webdavMerge.ts')
  const storageMap = new Map()
  const remoteFiles = new Map()
  let uploadCount = 0

  const makeWySong = (id, picUrl = '') => ({
    id: `wy_${id}`,
    source: 'wy',
    name: `歌曲 ${id}`,
    singer: `歌手 ${id}`,
    interval: '03:30',
    meta: { songId: id, albumName: '专辑', ...(picUrl ? { picUrl } : {}), qualitys: [], _qualitys: {} },
  })

  let localLists = {
    defaultList: [makeWySong('d1', 'https://img/d1.jpg')],
    loveList: [],
    tempList: [],
    userList: [
      {
        id: 'wy_pl6',
        name: '6',
        source: 'wy',
        sourceListId: '123456',
        locationUpdateTime: null,
        list: [
          makeWySong('a', 'https://img/a.jpg'),
          makeWySong('b', 'https://img/b.jpg'),
          makeWySong('c', 'https://img/c.jpg'),
        ],
      },
      {
        id: 'wy_gem',
        name: 'Gloria Tang Tsz-Kei',
        source: 'wy',
        sourceListId: '999999',
        locationUpdateTime: null,
        list: [makeWySong('g1', 'https://img/g1.jpg')],
      },
    ],
  }

  const settingState = {
    setting: {
      'sync.webdav.enable': true,
      'sync.webdav.syncLists': true,
      'sync.webdav.url': 'https://dav.jianguoyun.com/dav/',
      'sync.webdav.path': '/LX_Music/',
      'sync.webdav.lastSyncTimeLists': 0,
    },
  }
  const storageMock = {
    getData: async (k) => (storageMap.has(k) ? JSON.parse(JSON.stringify(storageMap.get(k))) : null),
    saveData: async (k, v) => { storageMap.set(k, JSON.parse(JSON.stringify(v))) },
    saveDataAtomic: async (entries) => {
      for (const [k, v] of entries) storageMap.set(k, JSON.parse(JSON.stringify(v)))
    },
  }
  const globals = {
    global: { state_event: { on: () => {} }, app_event: { on: () => {}, playHistoryUpdated: () => {}, download_list_changed: () => {} } },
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

  const webdavSync = loadModules(
    {
      '@/utils/webdav': {
        downloadFile: async (p) => (remoteFiles.has(p) ? remoteFiles.get(p) : null),
        uploadFile: async (p, content) => {
          if (!p.endsWith('listening_archive.json')) uploadCount++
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
          playHistory: [],
          downloadTasks: [],
          settings: {},
          userApis: { list: [], scripts: {} },
        }),
      },
      '@/utils/tools': { confirmDialog: async () => true, toast: () => {} },
      '@/core/common': { updateSetting: (patch) => Object.assign(settingState.setting, patch) },
      '@/store/setting/state': settingState,
      '@/utils/log': { log: { info: () => {}, warn: () => {}, error: () => {} } },
      '@/utils/common': { debounce: (fn) => fn },
      './opQueue': { clearOperationQueue: async () => {}, loadOperationQueue: async () => {} },
      '@/core/userApi.ts': { overwriteUserApis: async () => {} },
      '@/utils/data': { getPlayHistory: async () => [], savePlayHistory: async () => {} },
      '@/plugins/storage': storageMock,
      '@/utils/data/download': { normalizeDownloadTasksForSync: (t) => t, normalizeRemoteSyncedDownloadTasks: (t) => t, saveDownloadTasks: async () => {} },
      '@/store/download/state': { tasks: [] },
      '@/core/player/listeningStats': listeningStats,
      './webdavMerge': mergeMod,
    },
    globals
  )('src/core/sync/webdavSync.ts')

  // 1. Initial upload establishes saved base
  await webdavSync.triggerWebDAVSync(false)
  assert.equal(uploadCount, 1)

  // 2. Reorder tracks inside playlist '6' (pin 'c' to top -> [c, a, b]) and trigger sync:
  //    MUST preserve new local order and upload it to cloud (never revert to [a, b, c])!
  localLists.userList[0].list = [
    localLists.userList[0].list[2],
    localLists.userList[0].list[0],
    localLists.userList[0].list[1],
  ]
  await webdavSync.triggerWebDAVSync(false)
  assert.deepEqual(
    [...localLists.userList[0].list.map((t) => t.id)],
    ['wy_c', 'wy_a', 'wy_b']
  )
  const cloudAfterReorder = JSON.parse(remoteFiles.get('/LX_Music/playlists.json'))
  assert.deepEqual(
    [...cloudAfterReorder.data.userList[0].list.map((t) => t.id)],
    ['wy_c', 'wy_a', 'wy_b']
  )

  // 3. Delete playlist '6' locally and trigger sync -> MUST NOT resurrect '6' and MUST emit tombstone!
  localLists.userList = localLists.userList.filter((u) => u.id !== 'wy_pl6')
  await webdavSync.triggerWebDAVSync(false)
  assert.deepEqual([...localLists.userList.map((u) => u.id)], ['wy_gem'])
  const cloudAfterDelete = JSON.parse(remoteFiles.get('/LX_Music/playlists.json'))
  assert.deepEqual([...cloudAfterDelete.data.userList.map((u) => u.id)], ['wy_gem'])
  assert.ok(cloudAfterDelete.tombstones?.playlists?.wy_pl6 > 0)

  // Subsequent syncs stay clean with 0 uploads and never resurrect '6'
  const uploadsAfterDelete = uploadCount
  await webdavSync.triggerWebDAVSync(false)
  assert.equal(uploadCount, uploadsAfterDelete)
  assert.deepEqual([...localLists.userList.map((u) => u.id)], ['wy_gem'])

  // 4. Re-collect playlist '6' later -> clears tombstone and uploads freshly!
  localLists.userList.unshift({
    id: 'wy_pl6',
    name: '6',
    source: 'wy',
    sourceListId: '123456',
    locationUpdateTime: null,
    list: [makeWySong('c', 'https://img/c.jpg'), makeWySong('new1', 'https://img/new1.jpg')],
  })
  await webdavSync.triggerWebDAVSync(false)
  const cloudAfterRecollect = JSON.parse(remoteFiles.get('/LX_Music/playlists.json'))
  assert.deepEqual([...cloudAfterRecollect.data.userList.map((u) => u.id)], ['wy_pl6', 'wy_gem'])
  assert.equal(cloudAfterRecollect.tombstones?.playlists?.wy_pl6, undefined)

  // 5. Concurrent offline edits: desktop adds 'desk_new' (without picUrl) while mobile adds 'mob_new'
  const remoteSnapshot = JSON.parse(remoteFiles.get('/LX_Music/playlists.json'))
  remoteSnapshot.data.userList[0].list = [
    makeWySong('c'), // desktop stripped picUrl
    makeWySong('new1'),
    makeWySong('desk_new'),
  ]
  remoteFiles.set('/LX_Music/playlists.json', JSON.stringify(remoteSnapshot))
  localLists.userList[0].list.push(makeWySong('mob_new', 'https://img/mob_new.jpg'))

  await webdavSync.triggerWebDAVSync(false)
  const pl6 = localLists.userList.find((u) => u.id === 'wy_pl6')
  assert.deepEqual([...pl6.list.map((t) => t.id)], ['wy_c', 'wy_new1', 'wy_desk_new', 'wy_mob_new'])
  // Preserves mobile's existing cover picUrl even though desktop snapshot omitted picUrl!
  assert.equal(pl6.list.find((t) => t.id === 'wy_c').meta.picUrl, 'https://img/c.jpg')
})

test('ensureWebDAVSyncBaseInitialized bootstraps upgraded v1.0.6 users (prevents first-delete resurrection) without affecting brand-new devices', async () => {
  const mergeMod = loadModules()('src/core/sync/webdavMerge.ts')
  const makeSong = (id) => ({
    id: `wy_${id}`,
    source: 'wy',
    name: `Song ${id}`,
    singer: 'Singer',
    interval: '03:00',
    meta: { songId: id, albumName: 'Album', picUrl: '', qualitys: [], _qualitys: {} },
  })

  const createEnv = (lastSyncTimeLists, initialLocal, initialRemote) => {
    const storageMap = new Map()
    const remoteFiles = new Map()
    if (initialRemote) remoteFiles.set('/LX_Music/playlists.json', JSON.stringify(initialRemote))
    let localLists = JSON.parse(JSON.stringify(initialLocal))
    const settingState = {
      setting: {
        'sync.webdav.enable': true,
        'sync.webdav.syncLists': true,
        'sync.webdav.url': 'https://dav.jianguoyun.com/dav/',
        'sync.webdav.path': '/LX_Music/',
        'sync.webdav.lastSyncTimeLists': lastSyncTimeLists,
      },
    }
    const storageMock = {
      getData: async (k) => (storageMap.has(k) ? JSON.parse(JSON.stringify(storageMap.get(k))) : null),
      saveData: async (k, v) => { storageMap.set(k, JSON.parse(JSON.stringify(v))) },
      saveDataAtomic: async (entries) => {
        for (const [k, v] of entries) storageMap.set(k, JSON.parse(JSON.stringify(v)))
      },
    }
    const globals = {
      global: { state_event: { on: () => {} }, app_event: { on: () => {}, playHistoryUpdated: () => {}, download_list_changed: () => {} } },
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

    const syncMod = loadModules(
      {
        '@/utils/webdav': {
          downloadFile: async (p) => (remoteFiles.has(p) ? remoteFiles.get(p) : null),
          uploadFile: async (p, content) => { remoteFiles.set(p, content) },
        },
        '@/core/list': {
          overwriteListFull: async (next) => { localLists = JSON.parse(JSON.stringify(next)) },
        },
        './syncHelpers': {
          filterSensitiveSettingsForSync: (s) => s,
          getAllDataForSync: async () => ({
            lists: JSON.parse(JSON.stringify(localLists)),
            playHistory: [],
            downloadTasks: [],
            settings: {},
            userApis: { list: [], scripts: {} },
          }),
        },
        '@/utils/tools': { confirmDialog: async () => true, toast: () => {} },
        '@/core/common': { updateSetting: (patch) => Object.assign(settingState.setting, patch) },
        '@/store/setting/state': settingState,
        '@/utils/log': { log: { info: () => {}, warn: () => {}, error: () => {} } },
        '@/utils/common': { debounce: (fn) => fn },
        './opQueue': { clearOperationQueue: async () => {}, loadOperationQueue: async () => {} },
        '@/core/userApi.ts': { overwriteUserApis: async () => {} },
        '@/utils/data': { getPlayHistory: async () => [], savePlayHistory: async () => {} },
        '@/plugins/storage': storageMock,
        '@/utils/data/download': { normalizeDownloadTasksForSync: (t) => t, normalizeRemoteSyncedDownloadTasks: (t) => t, saveDownloadTasks: async () => {} },
        '@/store/download/state': { tasks: [] },
        '@/core/player/listeningStats': listeningStats,
        './webdavMerge': mergeMod,
      },
      globals
    )('src/core/sync/webdavSync.ts')

    return {
      syncMod,
      getLocal: () => localLists,
      setLocal: (next) => { localLists = next },
      getRemotePlaylists: () => JSON.parse(remoteFiles.get('/LX_Music/playlists.json')),
    }
  }

  // Case A: Upgraded user from v1.0.6 (`lastSyncTimeLists > 0`, no saved base yet)
  const sharedLists = {
    defaultList: [],
    loveList: [],
    tempList: [],
    userList: [
      { id: 'wy_6', name: '6', source: 'wy', sourceListId: '123', locationUpdateTime: null, list: [makeSong('1'), makeSong('2')] },
      { id: 'wy_keep', name: 'Keep', source: 'wy', sourceListId: '456', locationUpdateTime: null, list: [makeSong('9')] },
    ],
  }
  const upgraded = createEnv(1798000000000, sharedLists, { version: '2', lastModified: 1798000000000, data: sharedLists })
  const bootstrapped = await upgraded.syncMod.ensureWebDAVSyncBaseInitialized()
  assert.equal(bootstrapped, true)

  // Immediately delete playlist '6' on first launch after upgrade -> MUST NOT resurrect!
  const edited = upgraded.getLocal()
  edited.userList = edited.userList.filter((u) => u.id !== 'wy_6')
  upgraded.setLocal(edited)
  await upgraded.syncMod.triggerWebDAVSync(false)
  assert.deepEqual([...upgraded.getLocal().userList.map((u) => u.id)], ['wy_keep'])
  assert.deepEqual([...upgraded.getRemotePlaylists().data.userList.map((u) => u.id)], ['wy_keep'])
  assert.ok(upgraded.getRemotePlaylists().tombstones?.playlists?.wy_6 > 0)

  // Case B: Brand-new device (`lastSyncTimeLists === 0`) -> MUST NOT bootstrap base, so first sync unions safely!
  const freshLocal = {
    defaultList: [makeSong('phone_only')],
    loveList: [],
    tempList: [],
    userList: [],
  }
  const freshRemote = {
    version: '2',
    lastModified: 1798000000000,
    data: {
      defaultList: [makeSong('cloud_only')],
      loveList: [],
      tempList: [],
      userList: [],
    },
  }
  const brandNew = createEnv(0, freshLocal, freshRemote)
  assert.equal(await brandNew.syncMod.ensureWebDAVSyncBaseInitialized(), false)
  await brandNew.syncMod.triggerWebDAVSync(false)
  assert.deepEqual(
    [...brandNew.getLocal().defaultList.map((t) => t.id)].sort(),
    ['wy_cloud_only', 'wy_phone_only']
  )
})
