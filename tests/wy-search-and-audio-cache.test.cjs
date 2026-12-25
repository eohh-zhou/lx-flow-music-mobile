const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

test('mobile wy musicSearch uses /api/cloudsearch/pc and falls back to public cloudsearch when EAPI fails', async () => {
  const eapiCalls = []
  const httpCalls = []
  let eapiMode = 'ok'

  const sampleSong = {
    id: 186016,
    name: '晴天',
    ar: [{ id: 6452, name: '周杰伦' }],
    al: { id: 18905, name: '叶惠美', picUrl: 'https://p1.music.126.net/cover.jpg' },
    dt: 269000,
    fee: 1,
    alia: ['经典'],
    mv: 503212,
    originCoverType: 1,
    sq: { size: 28000000 },
    h: { size: 10800000 },
    m: { size: 6400000 },
    l: { size: 4300000 },
    privilege: { maxbr: 999000, maxBrLevel: 'lossless' },
  }

  const wySearch = loadModules({
    '../../request': {
      httpFetch: (url) => {
        httpCalls.push(url)
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: { code: 200, result: { songs: [sampleSong], songCount: 1 } },
          }),
        }
      },
    },
    '../../index': {
      sizeFormate: (n) => `${Math.round(n / 1048576)}M`,
      formatPlayTime: (sec) => {
        const m = Math.floor(sec / 60)
        const s = Math.floor(sec % 60)
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      },
    },
    './utils/index': {
      eapiRequest: (endpoint, payload) => {
        eapiCalls.push({ endpoint, payload })
        if (eapiMode === 'ok') {
          return {
            promise: Promise.resolve({
              body: { code: 200, result: { songs: [sampleSong], songCount: 42 } },
            }),
          }
        }
        return {
          promise: Promise.resolve({
            body: { code: 400, message: 'blocked' },
          }),
        }
      },
    },
    '@/store/setting/state': { __esModule: true, default: { setting: {} }, setting: {} },
    './musicDetail': { __esModule: true, default: { getList: async () => ({ list: [] }) } },
  })('src/utils/musicSdk/wy/musicSearch.js').default

  // 1. Primary EAPI /api/cloudsearch/pc succeeds
  const res1 = await wySearch.search('晴天', 1, 30)
  assert.equal(eapiCalls[0].endpoint, '/api/cloudsearch/pc')
  assert.equal(eapiCalls[0].payload.s, '晴天')
  assert.equal(eapiCalls[0].payload.type, 1)
  assert.equal(res1.total, 42)
  assert.equal(res1.list.length, 1)
  assert.equal(res1.list[0].name, '晴天')
  assert.equal(res1.list[0].singer, '周杰伦')
  assert.equal(res1.list[0].albumName, '叶惠美')
  assert.equal(res1.list[0].interval, '04:29')
  assert.ok(res1.list[0]._types.flac)
  assert.ok(res1.list[0]._types['320k'])
  assert.ok(res1.list[0]._types['128k'])
  assert.equal(httpCalls.length, 0)

  // 2. When EAPI fails, automatically falls back to public cloudsearch endpoint
  eapiMode = 'fail'
  const res2 = await wySearch.search('晴天', 1, 30)
  assert.equal(httpCalls.length, 1)
  assert.match(httpCalls[0], /^https:\/\/music\.163\.com\/api\/cloudsearch\/pc\?/)
  assert.equal(res2.list.length, 1)
  assert.equal(res2.list[0].songmid, 186016)
})

test('mobile audioCacheIndex + online getMusicUrl reuse downgraded on-disk cache and play taken-down songs offline', async () => {
  const storage = new Map()
  const urlStore = new Map()
  const onDiskCachedUrls = new Set()
  let apiShouldFail = false
  let apiCallCount = 0
  let apiReturnQuality = '320k'
  let apiReturnUrl = 'https://cdn.example.com/signed-v1/song-320k.mp3'

  const settingState = {
    setting: {
      'player.playQuality': 'flac',
      'common.wy_cookie': '',
    },
  }

  const audioCacheMod = loadModules({
    '@/plugins/storage': {
      getData: async (k) => (storage.has(k) ? JSON.parse(JSON.stringify(storage.get(k))) : null),
      saveData: async (k, v) => { storage.set(k, JSON.parse(JSON.stringify(v))) },
      removeData: async (k) => { storage.delete(k) },
    },
    '@/utils/data': {
      getMusicUrl: async (m, q) => urlStore.get(`${m.id}_${q}`) ?? '',
    },
    '@/plugins/player/utils': {
      isCached: async (url) => onDiskCachedUrls.has(url),
    },
    './sourceGuard': loadModules()('src/core/music/sourceGuard.ts'),
  })('src/core/music/audioCacheIndex.ts')

  const onlineMod = loadModules({
    '@/utils/data': {
      saveLyric: async () => {},
      saveMusicUrl: async (m, q, u) => { urlStore.set(`${m.id}_${q}`, u) },
      getMusicUrl: async (m, q) => urlStore.get(`${m.id}_${q}`) ?? '',
    },
    '@/core/list': { updateListMusics: async () => {} },
    '@/store/setting/state': { __esModule: true, default: settingState, ...settingState },
    '@/utils/musicSdk/wy': { __esModule: true, default: { cookie: { getMusicUrl: () => ({ promise: Promise.reject(new Error('no cookie')) }) } } },
    '@/utils/musicSdk/bili': {
      __esModule: true,
      default: {
        getMusicUrl: () => ({
          promise: apiShouldFail
            ? Promise.reject(new Error('bili video taken down'))
            : Promise.resolve({ url: 'https://upos-sz-mirror.bilivideo.com/bili-v1.m4s' }),
        }),
      },
    },
    '@/utils': { toOldMusicInfo: (m) => m },
    './utils': {
      buildLyricInfo: async (x) => x,
      getPlayQuality: (pref, m) => (m.meta._qualitys[pref] ? pref : '320k'),
      handleGetOnlineLyricInfo: async () => ({ lyricInfo: { lyric: '' }, musicInfo: {}, isFromCache: false }),
      handleGetOnlinePicUrl: async () => ({ url: '', musicInfo: {}, isFromCache: false }),
      getCachedLyricInfo: async () => null,
      QUALITY_RANK: ['master', 'atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '128k'],
      handleGetOnlineMusicUrl: async ({ musicInfo }) => {
        apiCallCount++
        if (apiShouldFail) throw new Error('song taken down / no copyright')
        return {
          url: apiReturnUrl,
          quality: apiReturnQuality,
          musicInfo,
          isFromCache: false,
        }
      },
    },
    './sourceGuard': loadModules()('src/core/music/sourceGuard.ts'),
    './audioCacheIndex': audioCacheMod,
    '@/utils/tools.ts': { toast: () => {} },
    '@/utils/musicSdk/wy/musicDetail.js': {
      fetchAndApplyDetailedQuality: async (m) => {
        if (apiShouldFail) throw new Error('offline')
        return m
      },
    },
    '@/store/user/state': { __esModule: true, default: { wy_vip_type: 0 }, wy_vip_type: 0 },
  })('src/core/music/online.ts')

  const track = {
    id: 'wy_186016',
    source: 'wy',
    name: '晴天',
    singer: '周杰伦',
    interval: '04:29',
    meta: {
      songId: 186016,
      albumName: '叶惠美',
      picUrl: '',
      _full: true,
      qualitys: [{ type: 'flac' }, { type: '320k' }, { type: '128k' }],
      _qualitys: { flac: {}, '320k': {}, '128k': {} },
    },
  }

  // 1. First play: user wants 'flac', custom API downgrades to '320k' -> ExoPlayer caches that URL on disk
  const url1 = await onlineMod.getMusicUrl({ musicInfo: track, isRefresh: false })
  assert.equal(url1, 'https://cdn.example.com/signed-v1/song-320k.mp3')
  assert.equal(apiCallCount, 1)
  onDiskCachedUrls.add(url1)

  // 2. Second play with same preference 'flac': MUST reuse verified on-disk cached 320k URL with 0 extra API calls!
  const url2 = await onlineMod.getMusicUrl({ musicInfo: track, isRefresh: false })
  assert.equal(url2, url1)
  assert.equal(apiCallCount, 1)

  // 3. Even if user clears temporary link cache (@music_url__), AND later the song is TAKEN DOWN online,
  //    AND user switches quality preference to 'hires' -> offline fallback MUST play the on-disk cached audio!
  urlStore.clear()
  apiShouldFail = true
  settingState.setting['player.playQuality'] = 'hires'
  track.meta._qualitys.hires = {}
  const offlineUrl = await onlineMod.getMusicUrl({ musicInfo: track, isRefresh: false })
  assert.equal(offlineUrl, url1)

  // 4. Legacy cached track (cached before audioCacheIndex existed, only in @music_url__<id>_128k):
  //    when taken down online, offline fallback MUST rescue it from legacy urlStore + SimpleCache!
  const legacyTrack = {
    id: 'tx_legacy_999',
    source: 'tx',
    name: '绝版旧歌',
    singer: '歌手',
    interval: '03:40',
    meta: {
      songId: 'legacy999',
      albumName: '老专辑',
      picUrl: '',
      qualitys: [{ type: 'flac' }, { type: '128k' }],
      _qualitys: { flac: {}, '128k': {} },
    },
  }
  const legacyDiskUrl = 'https://dl.stream.qqmusic.qq.com/legacy-128k.mp3'
  urlStore.set('tx_legacy_999_128k', legacyDiskUrl)
  onDiskCachedUrls.add(legacyDiskUrl)
  const rescued = await onlineMod.getMusicUrl({ musicInfo: legacyTrack, isRefresh: false })
  assert.equal(rescued, legacyDiskUrl)

  // 5. Bilibili track cached once stays playable offline even after video takedown!
  apiShouldFail = false
  const biliTrack = {
    id: 'bili_BV1xx411c7mD_1',
    source: 'bili',
    name: 'B站翻唱',
    singer: 'UP主',
    interval: '03:20',
    meta: { songId: 'BV1xx411c7mD', albumName: '', picUrl: '', qualitys: [], _qualitys: { '320k': {} } },
  }
  const biliUrl1 = await onlineMod.getMusicUrl({ musicInfo: biliTrack, isRefresh: false })
  onDiskCachedUrls.add(biliUrl1)
  apiShouldFail = true
  const biliOffline = await onlineMod.getMusicUrl({ musicInfo: biliTrack, isRefresh: true })
  assert.equal(biliOffline, biliUrl1)

  // 6. Clearing audio cache index removes indexed entries cleanly
  assert.ok((await audioCacheMod.getAudioCacheTrackCount()) >= 2)
  await audioCacheMod.clearAudioCacheIndex()
  assert.equal(await audioCacheMod.getAudioCacheTrackCount(), 0)
})

test('CacheDashboard exposes 4 GB cap and offline audio cache index wiring', () => {
  const dashSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Setting/settings/Other/CacheDashboard.tsx'),
    'utf8'
  )
  assert.match(dashSrc, /4096/)
  assert.match(dashSrc, /audioCacheTrackCount/)
})
