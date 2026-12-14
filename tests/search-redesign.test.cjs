const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

test('all locale packs define Bilibili real and alias source labels so SourceSelector never renders a blank row', () => {
  for (const langFile of ['src/lang/zh-cn.json', 'src/lang/zh-tw.json', 'src/lang/en-us.json']) {
    const json = JSON.parse(fs.readFileSync(path.join(mobileRoot, langFile), 'utf8'))
    assert.ok(json.source_real_bili && json.source_real_bili.trim().length > 0, `${langFile} missing source_real_bili`)
    assert.ok(json.source_alias_bili && json.source_alias_bili.trim().length > 0, `${langFile} missing source_alias_bili`)
    assert.ok(json.source_real_all && json.source_real_all.trim().length > 0, `${langFile} missing source_real_all`)
  }
})

test('getSearchSetting defaults to aggregated search, migrates legacy defaults once, and remembers user manual choices', async () => {
  const createDataModule = (initialStored) => {
    let saved = initialStored ? { ...initialStored } : null
    const constant = loadModules({
      '../utils/pixelRatio': { scaleSizeW: (v) => v, scaleSizeH: (v) => v },
      'react-native': {
        Platform: { OS: 'android' },
        NativeModules: { FlowDrive: { packageName: 'com.lxflow.music.mobile' } },
      },
    })('src/config/constant.ts')

    const dataMod = loadModules({
      '@/plugins/storage': {
        getData: async () => (saved ? { ...saved } : null),
        saveData: async (_k, v) => {
          saved = { ...v }
        },
        getAllKeys: async () => [],
        removeDataMultiple: async () => {},
        saveDataMultiple: async () => {},
        removeData: async () => {},
        getDataMultiple: async () => [],
      },
      '@/config/constant': constant,
      './common': {
        throttle: (fn) => () => fn(),
      },
    })('src/utils/data.ts')

    return { dataMod, getSaved: () => saved }
  }

  // 1. Fresh install defaults to 'all'
  {
    const { dataMod } = createDataModule(null)
    const setting = await dataMod.getSearchSetting()
    assert.equal(setting.source, 'all')
    assert.equal(setting.defaultAllMigrated, true)
  }

  // 2. Legacy stored setting without defaultAllMigrated migrates once to 'all'
  {
    const { dataMod, getSaved } = createDataModule({ source: 'kw', temp_source: 'kw', type: 'music' })
    const migrated = await dataMod.getSearchSetting()
    assert.equal(migrated.source, 'all')
    assert.equal(migrated.defaultAllMigrated, true)
    assert.equal(getSaved().source, 'all')
    assert.equal(getSaved().defaultAllMigrated, true)

    // 3. After user manually switches to 'tx', subsequent reads remember 'tx'
    await dataMod.saveSearchSetting({ source: 'tx' })
    const remembered = await dataMod.getSearchSetting()
    assert.equal(remembered.source, 'tx')
    assert.equal(getSaved().source, 'tx')
  }

  // 4. Reloading with already migrated user choice ('wy') preserves 'wy'
  {
    const { dataMod } = createDataModule({ source: 'wy', temp_source: 'wy', type: 'music', defaultAllMigrated: true })
    const persisted = await dataMod.getSearchSetting()
    assert.equal(persisted.source, 'wy')
  }

  // 5. Stored hidden source ('git') safely falls back to 'all'
  {
    const { dataMod, getSaved } = createDataModule({ source: 'git', temp_source: 'git', type: 'music', defaultAllMigrated: true })
    const sanitized = await dataMod.getSearchSetting()
    assert.equal(sanitized.source, 'all')
    assert.notEqual(sanitized.temp_source, 'git')
    assert.equal(getSaved().source, 'all')
  }
})

test('search discovery helpers extract taste keywords, rotate Guess You Like, merge hot charts, and route data per platform', async () => {
  const calls = []
  const fakeTrack = (source, id, name, singer) => ({
    id: `${source}_${id}`,
    name,
    singer,
    source,
    interval: '03:30',
    meta: { songId: id, albumName: '', picUrl: '', qualitys: [], _qualitys: {} },
  })
  const discovery = loadModules({
    '@/utils/musicSdk': {
      tx: {
        hotSearch: { getList: async () => { calls.push('tx:hot'); return { list: ['QQ热词一', 'QQ热词二'] } } },
        leaderboard: {
          listDetailRequest: async (topid) => {
            calls.push(`tx:board:${topid}`)
            return { body: { code: 0, toplist: { data: { songInfoList: [{ id: topid, title: `QQ榜${topid}` }] } } } }
          },
          filterData: (arr) => arr.map((x) => fakeTrack('tx', x.id, x.title, 'QQ歌手')),
        },
      },
      wy: {
        hotSearch: { getList: async () => { calls.push('wy:hot'); return { list: ['网易热词一', '网易热词二'] } } },
        leaderboard: {},
      },
      kw: {
        hotSearch: { getList: async () => { calls.push('kw:hot'); return { list: ['酷我热词一', '酷我热词二'] } } },
        leaderboard: {
          getList: async (id) => {
            calls.push(`kw:board:${id}`)
            return { list: [fakeTrack('kw', id, `酷我榜${id}`, '酷我歌手')] }
          },
        },
      },
      kg: {
        hotSearch: { getList: async () => { calls.push('kg:hot'); return { list: ['酷狗热词一'] } } },
        leaderboard: {
          getUrl: (_p, id) => `kg://${id}`,
          getData: async (url) => {
            calls.push(`kg:board:${url}`)
            return { body: { errcode: 0, data: { info: [{ id: url }] } } }
          },
        },
      },
      mg: {
        hotSearch: { getList: async () => { calls.push('mg:hot'); return { list: ['咪咕热词一'] } } },
        leaderboard: {
          getList: async (id) => {
            calls.push(`mg:board:${id}`)
            return { list: [fakeTrack('mg', id, `咪咕榜${id}`, '咪咕歌手')] }
          },
        },
      },
    },
    '@/utils/request': {
      httpFetch: (url) => ({
        promise: (async () => {
          calls.push(`http:${url}`)
          if (url.includes('music.163.com')) {
            return { statusCode: 200, body: { code: 200, playlist: { tracks: [{ id: 101, name: '网易热歌A', ar: [{ name: '网易歌手' }] }] } } }
          }
          if (url.includes('api.bilibili.com')) {
            return {
              statusCode: 200,
              body: {
                code: 0,
                data: {
                  list: [
                    { bvid: 'BV17VZpY1ENA', title: '《B站神曲》翻唱', owner: { name: '音乐UP' }, duration: 180, pic: 'https://i0.hdslb.com/a.jpg', tname: '翻唱' },
                    { bvid: 'BV1zKZrYAEi8', title: '《B站翻唱2》', owner: { name: '音乐UP2' }, duration: 200, pic: 'https://i0.hdslb.com/b.jpg', tname: '翻唱' },
                    { bvid: 'BV11eZ8Y5EVi', title: '《B站翻唱3》', owner: { name: '音乐UP3' }, duration: 210, pic: 'https://i0.hdslb.com/c.jpg', tname: '翻唱' },
                  ],
                },
              },
            }
          }
          return { statusCode: 404, body: {} }
        })(),
      }),
    },
    '@/utils/musicSdk/wy/musicDetail': {
      filterList: async ({ songs }) => songs.map((s) => fakeTrack('wy', s.id, s.name, '网易歌手')),
    },
    '@/utils/musicSdk/kg/quality_detail': {
      filterData: async (items) => items.map((x, idx) => fakeTrack('kg', idx + 1, `酷狗曲${idx + 1}`, '酷狗歌手')),
    },
    '@/utils/musicSdk/bili/utils': {
      getBilibiliData: async () => ({
        list: [
          { bvid: 'BV17VZpY1ENA', title: '《B站神曲》翻唱', owner: { name: '音乐UP' }, duration: 180, pic: 'https://i0.hdslb.com/a.jpg', tname: '翻唱' },
          { bvid: 'BV1zKZrYAEi8', title: '《B站翻唱2》', owner: { name: '音乐UP2' }, duration: 200, pic: 'https://i0.hdslb.com/b.jpg', tname: '翻唱' },
          { bvid: 'BV11eZ8Y5EVi', title: '《B站翻唱3》', owner: { name: '音乐UP3' }, duration: 210, pic: 'https://i0.hdslb.com/c.jpg', tname: '翻唱' },
        ],
      }),
      normalizeImage: (u) => u,
      parseDurationText: (d) => Number(d) || 0,
      parseTrackMetadata: (title, _sub, up) => ({ name: title, singer: up }),
      stripHtml: (s) => String(s || ''),
    },
    '@/utils': {
      formatPlayTime: () => '03:00',
      toNewMusicInfo: (x) => ({ ...x, id: x.id || `${x.source}_${x.songmid}`, meta: x.meta || { songId: x.songmid } }),
    },
    '@/config/constant': { LIST_IDS: { LOVE: 'love', DEFAULT: 'default' } },
    '@/utils/listManage': { getListMusicSync: () => [] },
    '@/store/list/state': { userList: [] },
  })('src/core/search/discovery.ts')

  const taste = discovery.extractTasteKeywordsFromTracks([
    { name: '富士山下', singer: '陈奕迅' },
    { name: '十年', singer: '陈奕迅' },
    { name: '遇见 (Live)', singer: '孙燕姿' },
    { name: '未知曲目', singer: '未知歌手' },
  ])
  assert.equal(taste[0], '陈奕迅')
  assert.equal(taste.includes('未知歌手'), false)
  assert.ok(taste.includes('孙燕姿'))

  const page0 = discovery.buildGuessYouLikePage({
    tasteWords: ['陈奕迅', '孙燕姿', '林俊杰'],
    hotWords: ['周杰伦', '邓紫棋', '薛之谦', '陶喆', '王菲', '毛不易'],
    historyWords: ['陈奕迅'],
    page: 0,
    pageSize: 6,
  })
  assert.equal(page0.length, 6)
  // Recently searched word '陈奕迅' is deferred rather than first item
  assert.notEqual(page0[0], '陈奕迅')

  const platformPage = discovery.buildGuessYouLikePage({
    tasteWords: ['陈奕迅', '孙燕姿'],
    hotWords: ['酷我热词一', '酷我热词二', '酷我热词三', '酷我热词四'],
    historyWords: [],
    page: 0,
    pageSize: 6,
    preferHotFirst: true,
  })
  assert.equal(platformPage[0], '酷我热词一')
  assert.equal(platformPage[1], '酷我热词二')

  const page1 = discovery.buildGuessYouLikePage({
    tasteWords: ['陈奕迅', '孙燕姿', '林俊杰'],
    hotWords: ['周杰伦', '邓紫棋', '薛之谦', '陶喆', '王菲', '毛不易'],
    historyWords: ['陈奕迅'],
    page: 1,
    pageSize: 6,
  })
  assert.equal(page1.length, 6)
  assert.notDeepEqual(page0, page1)

  const chart = discovery.buildHotSearchChart(['我不难过', '恋爱的条件', '九张机'], ['恋爱的条件', '陈奕迅', '一眼万年'], 6)
  assert.equal(chart.length, 6)
  assert.equal(chart[0].keyword, '我不难过')
  assert.equal(chart[0].badge, '爆')
  assert.equal(chart[1].badge, '爆')
  assert.equal(chart[2].badge, '热')
  // Deduplicated across platforms
  assert.equal(chart.filter((i) => i.keyword === '恋爱的条件').length, 1)

  // Verify each platform fetches its own charts & hot words independently
  const kwSnap = await discovery.fetchSearchDiscoveryCharts('kw', true)
  assert.equal(kwSnap.source, 'kw')
  assert.equal(kwSnap.hotWords[0], '酷我热词一')
  assert.equal(kwSnap.charts[0].title, '酷我热搜榜')
  assert.equal(kwSnap.charts[1].title, '酷我热歌榜')
  assert.ok(kwSnap.charts[1].playableTracks.length > 0)

  const wySnap = await discovery.fetchSearchDiscoveryCharts('wy', true)
  assert.equal(wySnap.source, 'wy')
  assert.equal(wySnap.hotWords[0], '网易热词一')
  assert.equal(wySnap.charts[0].title, '网易热搜榜')
  assert.equal(wySnap.charts[1].title, '网易热歌榜')

  const txSnap = await discovery.fetchSearchDiscoveryCharts('tx', true)
  assert.equal(txSnap.source, 'tx')
  assert.equal(txSnap.hotWords[0], 'QQ热词一')
  assert.equal(txSnap.charts[0].title, 'QQ 热搜榜')
  assert.equal(txSnap.charts[1].title, 'QQ 热歌榜')

  const biliSnap = await discovery.fetchSearchDiscoveryCharts('bili', true)
  assert.equal(biliSnap.source, 'bili')
  assert.equal(biliSnap.charts[0].title, 'B站音乐热榜')
  assert.equal(biliSnap.charts[1].title, 'B站翻唱榜')
  assert.ok(biliSnap.charts[0].playableTracks[0].id.startsWith('bili_'))
})

test('Gitcode is hidden from visible musicSdk sources while module remains wired for legacy playlists', () => {
  const sdkIndex = fs.readFileSync(path.join(mobileRoot, 'src/utils/musicSdk/index.js'), 'utf8')
  const sourcesArrayMatch = sdkIndex.match(/sources:\s*\[([\s\S]*?)\]/)
  assert.ok(sourcesArrayMatch, 'musicSdk/index.js should define sources array')
  assert.equal(/id:\s*['"]git['"]/.test(sourcesArrayMatch[1]), false, 'git must be hidden from visible sources list')
  assert.match(sdkIndex, /\bgit,/, 'git module property should remain exported for backwards compatibility')
})

test('NetEase-style Search screen keeps 4 search tabs, pins HistorySearch first, and prioritizes Aggregated Search', () => {
  const blankView = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/Search/BlankView/index.tsx'), 'utf8')
  const historyIdx = blankView.indexOf('<HistorySearch')
  const guessIdx = blankView.indexOf('猜你喜欢')
  const chartsIdx = blankView.indexOf('chartsRow')
  assert.ok(historyIdx > 0, 'BlankView should render HistorySearch')
  assert.ok(guessIdx > historyIdx, 'HistorySearch must appear above 猜你喜欢')
  assert.ok(chartsIdx > guessIdx, 'Horizontal chart cards must appear below 猜你喜欢')

  const typeSelector = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/Search/SearchTypeSelector.tsx'), 'utf8')
  assert.match(typeSelector, /\['music',\s*'songlist',\s*'singer',\s*'album'\]/)

  const musicState = fs.readFileSync(path.join(mobileRoot, 'src/store/search/music/state.ts'), 'utf8')
  assert.match(musicState, /source:\s*'all'/)
  assert.match(musicState, /sources:\s*\['all'\]/)

  const songlistState = fs.readFileSync(path.join(mobileRoot, 'src/store/search/songlist/state.ts'), 'utf8')
  assert.match(songlistState, /source:\s*'all'/)
  assert.match(songlistState, /sources:\s*\['all'\]/)

  const sourceSelector = fs.readFileSync(path.join(mobileRoot, 'src/components/SourceSelector.tsx'), 'utf8')
  assert.match(sourceSelector, /\|\|\s*String\(s\)/)
})
