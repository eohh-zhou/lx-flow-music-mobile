const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

test('SonglistDetail handleCollect matches existing NetEase playlist regardless of sourceListId prefix and refreshes songs', async () => {
  const syncedTargets = []
  const updatedLists = []
  const createdLists = []
  const clearedCaches = []
  const fetchedRefreshFlags = []
  const toasts = []

  const listState = {
    userList: [
      {
        id: 'wy_existing_md5',
        name: '6',
        source: 'wy',
        sourceListId: '123456', // Note: stored without "wy__" prefix!
        locationUpdateTime: null,
      },
    ],
    tempListMeta: { id: '' },
  }

  const actionMod = loadModules(
    {
      '@/core/list': {
        createList: async (arg) => createdLists.push(arg),
        setTempList: async () => {},
        updateUserList: async (infos) => updatedLists.push(...infos),
      },
      '@/core/player/player': { playList: async () => {} },
      '@/core/songlist': {
        clearSonglistDetailCache: (source, id) => clearedCaches.push(`${source}:${id}`),
        getListDetail: async () => ({ list: [] }),
        getListDetailAll: async (_source, _id, isRefresh) => {
          fetchedRefreshFlags.push(Boolean(isRefresh))
          return [{ id: 'wy_1', name: '新歌' }]
        },
      },
      '@/config/constant': { LIST_IDS: { TEMP: 'temp' } },
      '@/store/list/state': { __esModule: true, default: listState, ...listState },
      '@/core/syncSourceList': {
        __esModule: true,
        default: async (target) => syncedTargets.push(target),
      },
      '@/utils/tools': {
        confirmDialog: async () => true,
        toMD5: () => 'md5_for_123456',
        toast: (m) => toasts.push(m),
      },
    },
    {
      global: {
        i18n: {
          t: (key, vars) => (vars?.name ? `${key}:${vars.name}` : key),
        },
      },
    }
  )('src/screens/SonglistDetail/listAction.ts')

  // 1. Existing playlist with raw sourceListId="123456" MUST be found & updated via syncSourceList (not silently dropped!)
  await actionMod.handleCollect('123456', 'wy', '6')
  assert.equal(createdLists.length, 0)
  assert.equal(syncedTargets.length, 1)
  assert.equal(syncedTargets[0].id, 'wy_existing_md5')
  assert.equal(syncedTargets[0].sourceListId, '123456')
  assert.ok(toasts.some((m) => m.includes('list_update_success:6')))

  // 2. Existing playlist with legacy prefixed sourceListId="wy__777" MUST be matched and normalized back to "777"
  listState.userList.push({
    id: 'wy_legacy_777',
    name: 'Legacy',
    source: 'wy',
    sourceListId: 'wy__777',
    locationUpdateTime: null,
  })
  await actionMod.handleCollect('777', 'wy', 'Legacy')
  assert.equal(updatedLists.length, 1)
  assert.equal(updatedLists[0].sourceListId, '777')
  assert.equal(syncedTargets.length, 2)

  // 3. Brand new playlist MUST force isRefresh=true and clear detail cache so newly added songs are included
  await actionMod.handleCollect('888888', 'wy', '新收藏歌单')
  assert.equal(createdLists.length, 1)
  assert.equal(createdLists[0].sourceListId, '888888')
  assert.deepEqual([...fetchedRefreshFlags], [true])
  assert.ok(clearedCaches.includes('wy:888888'))
})

test('wy songList fetches full trackIds when tracks array is truncated and syncSourceList awaits overwrite & resets scroll position', async () => {
  const detailCalls = []
  const wySongList = loadModules({
    './utils/crypto': { weapi: (d) => d, linuxapi: (d) => d },
    '../../request': {
      httpFetch: () => ({
        promise: Promise.resolve({
          statusCode: 200,
          body: {
            code: 200,
            playlist: {
              name: '6',
              playCount: 100,
              coverImgUrl: 'https://img/cover.jpg',
              description: '',
              creator: { nickname: 'me' },
              userId: 1,
              // Truncated tracks (only 1 item), while trackIds & privileges both have 3 items!
              tracks: [{ id: 101, name: '旧歌1', ar: [{ name: 'A' }], al: { name: 'Al', picUrl: 'https://img/1.jpg' }, dt: 180000 }],
              trackIds: [{ id: 103 }, { id: 102 }, { id: 101 }],
            },
            privileges: [{ id: 103, maxbr: 320000 }, { id: 102, maxbr: 320000 }, { id: 101, maxbr: 320000 }],
          },
        }),
      }),
    },
    '../../index': {
      formatPlayTime: () => '03:00',
      sizeFormate: () => '10M',
      dateFormat: () => '2026-12-25',
      formatPlayCount: () => '100',
    },
    './musicDetail': {
      __esModule: true,
      default: {
        getList: async (ids) => {
          detailCalls.push([...ids])
          return {
            list: ids.map((id) => ({
              songmid: id,
              name: `Song ${id}`,
              singer: 'Singer',
              source: 'wy',
              img: `https://img/${id}.jpg`,
            })),
          }
        },
      },
    },
    './utils/index': { eapiRequest: () => ({ promise: Promise.resolve({}) }) },
    '../utils': { formatSingerName: () => 'Singer' },
    '@/store/setting/state': {
      __esModule: true,
      default: { setting: { 'common.wy_cookie': 'MUSIC_U=valid_cookie_token' } },
      setting: { 'common.wy_cookie': 'MUSIC_U=valid_cookie_token' },
    },
  })('src/utils/musicSdk/wy/songList.js').default

  const res = await wySongList.getListDetail('123456', 1)
  assert.equal(detailCalls.length, 1)
  assert.deepEqual(detailCalls[0], [103, 102, 101])
  assert.deepEqual([...res.list.map((s) => s.songmid)], [103, 102, 101])

  // Verify syncSourceList awaits overwriteListMusics, normalizes prefixed sourceListId, and resets scroll position to 0
  const events = []
  const syncMod = loadModules({
    '@/utils/data': {
      saveListPosition: async (id, pos) => events.push(`pos:${id}:${pos}`),
      setListUpdateTime: async (id) => events.push(`time:${id}`),
    },
    './list': {
      overwriteListMusics: async (id, list) => {
        await new Promise((r) => setTimeout(r, 10))
        events.push(`overwrite:${id}:${list.length}`)
      },
      setFetchingListStatus: () => {},
    },
    '@/core/songlist': {
      clearSonglistDetailCache: (s, id) => events.push(`clear:${s}:${id}`),
      getListDetailAll: async (s, id, refresh) => {
        events.push(`fetch:${s}:${id}:${refresh}`)
        return [{ id: 'wy_103' }, { id: 'wy_102' }, { id: 'wy_101' }]
      },
    },
    '@/core/leaderboard': { getListDetailAll: async () => [] },
  })('src/core/syncSourceList.ts')

  await syncMod.default({ id: 'wy_pl6', name: '6', source: 'wy', sourceListId: 'wy__123456' })
  assert.deepEqual(events, [
    'clear:wy:123456',
    'fetch:wy:123456:true',
    'overwrite:wy_pl6:3',
    'pos:wy_pl6:0',
    'time:wy_pl6',
  ])
})

test('Mylist List, OnlineList, MusicReorderView, ActiveList and SonglistDetail uphold blank-screen & refresh fixes', () => {
  const myListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/List.tsx'),
    'utf8'
  )
  assert.match(myListSrc, /removeClippedSubviews=\{false\}/)
  assert.match(myListSrc, /scrollToIndex/)
  assert.match(myListSrc, /onScrollToIndexFailed/)
  assert.match(myListSrc, /isUpdatingListRef/)

  const onlineListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/components/OnlineList/List.tsx'),
    'utf8'
  )
  assert.match(onlineListSrc, /removeClippedSubviews=\{false\}/)

  const reorderSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/MusicReorderView.tsx'),
    'utf8'
  )
  assert.match(reorderSrc, /saveListPosition\(listId,\s*0\)/)
  assert.match(reorderSrc, /onSaved\?\.\(\)/)
  const pinTopBlock = reorderSrc.match(/const handlePinTop[\s\S]*?toast\(/)?.[0] || ''
  assert.ok(pinTopBlock.length > 0)
  assert.doesNotMatch(pinTopBlock, /scrollToOffset/)

  const activeListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/ActiveList.tsx'),
    'utf8'
  )
  assert.match(activeListSrc, /available_updates/)
  assert.match(activeListSrc, /handleSync/)

  const detailMusicListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/SonglistDetail/MusicList.tsx'),
    'utf8'
  )
  assert.match(detailMusicListSrc, /!isRefresh\s*&&/)
})

test('core/songlist getListDetailAll handles duplicate/missing tracks without crashing when total > returned items', async () => {
  const page1Items = Array.from({ length: 30 }, (_, idx) => ({
    id: `wy_${idx + 1}`,
    songmid: idx + 1,
    name: `Song ${idx + 1}`,
    singer: 'Singer',
    source: 'wy',
  }))
  const page2Items = Array.from({ length: 28 }, (_, idx) => ({
    id: `wy_${idx + 31}`,
    songmid: idx + 31,
    name: `Song ${idx + 31}`,
    singer: 'Singer',
    source: 'wy',
  }))
  let pageCalls = 0

  const songlistMod = loadModules({
    '@/store/songlist/state': { __esModule: true, default: { sortList: {}, tags: {} } },
    '@/store/songlist/action': {
      __esModule: true,
      default: {
        setTags: () => {},
        setListInfo: () => {},
        setList: () => {},
        clearList: () => {},
        setListDetailInfo: () => {},
        setListDetail: () => {},
        clearListDetail: () => {},
      },
    },
    '@/utils': {
      deduplicationList: (list) => {
        const seen = new Set()
        return list.filter((item) => {
          if (seen.has(item.id)) return false
          seen.add(item.id)
          return true
        })
      },
      toNewMusicInfo: (m) => m,
    },
    '@/utils/musicSdk': {
      __esModule: true,
      default: {
        wy: {
          songList: {
            getListDetail: async (_id, page) => {
              pageCalls++
              if (page === 1) return { list: [...page1Items], total: 65, limit: 30, page: 1, source: 'wy', info: {} }
              if (page === 2) return { list: [...page2Items], total: 65, limit: 30, page: 2, source: 'wy', info: {} }
              // Page 3 returns empty because 7 tracks were deleted/unavailable on NetEase
              return { list: [], total: 65, limit: 30, page: 3, source: 'wy', info: {} }
            },
          },
        },
      },
    },
  })('src/core/songlist.ts')

  const all = await songlistMod.getListDetailAll('wy', '999', true)
  assert.equal(all.length, 58)
  assert.equal(pageCalls, 3)
})

test('deep audit fixes: ListNameEdit prefill, Mine playlist menu, drawer render, sort scroll reset, play highlight, and reorder cancel guard', () => {
  const nameEditSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MyList/ListNameEdit.tsx'),
    'utf8'
  )
  assert.match(nameEditSrc, /positionRef\.current\s*=\s*-1/)
  assert.match(nameEditSrc, /handleShow\(''\)/)
  assert.match(nameEditSrc, /handleShow\(initialName\)/)
  assert.doesNotMatch(nameEditSrc, /position\s*==\s*-1\s*\?\s*''\s*:/)

  const mineSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/Mine.tsx'),
    'utf8'
  )
  assert.match(mineSrc, /MinePlaylistRow/)
  assert.match(mineSrc, /handleRemoveUserList/)
  assert.match(mineSrc, /handleSyncUserList/)
  assert.match(mineSrc, /dots-vertical/)

  const drawerListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MyList/List.tsx'),
    'utf8'
  )
  assert.match(drawerListSrc, /removeClippedSubviews=\{false\}/)

  const drawerMenuSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MyList/ListMenu.tsx'),
    'utf8'
  )
  assert.match(drawerMenuSrc, /userList\.source\s*&&\s*userList\.sourceListId/)

  const listSortSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MyList/ListMusicSort.tsx'),
    'utf8'
  )
  assert.match(listSortSrc, /saveListPosition\(id,\s*0\)/)
  assert.match(listSortSrc, /finally\s*\{[\s\S]*setFetchingListStatus\(id,\s*false\)/)

  const musicListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/List.tsx'),
    'utf8'
  )
  assert.match(musicListSrc, /useActivePlayState/)
  assert.match(musicListSrc, /playingId=\{playingId\}/)
  assert.doesNotMatch(musicListSrc, /playingId=\{playerState\.playMusicInfo/)

  const reorderSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/MusicReorderView.tsx'),
    'utf8'
  )
  assert.match(reorderSrc, /handleCancel/)
  assert.match(reorderSrc, /confirmDialog/)
  assert.match(reorderSrc, /onScrollToIndexFailed/)

  const dataInitSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/core/init/dataInit.ts'),
    'utf8'
  )
  assert.match(dataInitSrc, /ensureWebDAVSyncBaseInitialized/)
})
