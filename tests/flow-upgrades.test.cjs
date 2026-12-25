const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')

test('accentInk uses perceptual white-text threshold and flow palette exposes semantic aliases', () => {
  const flow = loadModules({
    '@/store/theme/hook': {
      useTheme: () => ({
        isDark: true,
        'c-primary': '#E11D48',
        'c-primary-alpha-900': 'rgba(225,29,72,0.16)',
      }),
    },
  })('src/theme/flow.ts')

  assert.equal(flow.accentInk('#E11D48'), '#FFFFFF')
  assert.equal(flow.accentInk('#7C3AED'), '#FFFFFF')
  assert.equal(flow.accentInk('#2563EB'), '#FFFFFF')
  assert.equal(flow.accentInk('#10B981'), '#FFFFFF')
  assert.equal(flow.accentInk('#FDE047'), '#101114')
  assert.equal(flow.accentInk('#F8FAFC'), '#101114')

  const colors = flow.useFlowColors()
  assert.equal(colors.dark, true)
  assert.equal(colors.bg, colors.background)
  assert.equal(colors.card, colors.inset)
  assert.equal(colors.accentSoft, colors.tint)
  assert.equal(colors.onAccent, '#FFFFFF')
})

test('new Flow routes map to expected primary tabs without altering top-level tabs', () => {
  const { FLOW_TABS, primaryTab } = loadModules()('src/config/flowUi.ts')
  assert.equal(FLOW_TABS.length, 4)
  assert.equal(primaryTab('nav_roam'), 'nav_roam')
  assert.equal(primaryTab('nav_recommendations'), 'nav_online')
  assert.equal(primaryTab('nav_bilibili'), 'nav_online')
  assert.equal(primaryTab('nav_listening'), 'nav_mine')
  assert.equal(primaryTab('nav_local'), 'nav_mine')
})

test('Bilibili utils parse links, clean titles, and prefer https upos- origin audio streams', () => {
  const bili = loadModules({
    '../../request': { httpFetch: () => ({ promise: Promise.resolve({}) }) },
  })('src/utils/musicSdk/bili/utils.js')

  assert.equal(bili.isBilibiliListInput('BV1xx411c7mD'), true)
  assert.equal(bili.isBilibiliListInput('https://b23.tv/abc123'), true)
  assert.equal(bili.isBilibiliListInput('普通搜索关键词'), false)

  assert.equal(bili.parseBilibiliListInput('BV1xx411c7mD').key, 'video:BV1xx411c7mD')
  assert.equal(bili.parseBilibiliListInput('https://www.bilibili.com/medialist/detail/ml123456').key, 'fav:123456')
  assert.equal(bili.parseBilibiliListInput('https://space.bilibili.com/98765/lists/54321?type=season').key, 'season:98765:54321')
  assert.equal(bili.parseBilibiliListInput('https://space.bilibili.com/98765/channel/seriesdetail?sid=112233').key, 'series:98765:112233')
  assert.equal(bili.parseBilibiliListInput('https://b23.tv/xyz999').type, 'short')

  const parsed = bili.parseTrackMetadata('【4K无损】周杰伦《晴天》高音质MV')
  assert.equal(parsed.name, '晴天')
  assert.equal(parsed.singer, '周杰伦')

  const picked = bili.pickAudioUrl([
    {
      mimeType: 'audio/mp4',
      bandwidth: 64000,
      baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/low.m4s',
    },
    {
      mimeType: 'audio/mp4',
      bandwidth: 192000,
      baseUrl: 'https://xy123x45x67x89xy.mcdn.bilivideo.cn/pcdn.m4s',
      backupUrl: [
        'http://upos-sz-mirrorali.bilivideo.com/high-http.m4s',
        'https://upos-sz-mirrorhw.bilivideo.com/high-https.m4s',
      ],
    },
  ])
  assert.equal(picked, 'https://upos-sz-mirrorhw.bilivideo.com/high-https.m4s')
})

test('recommendation algorithm filters owned/blocked/recent tracks, applies MMR cap, and supports dismiss/undo backfill', () => {
  const algo = loadModules()('src/core/recommendation/algorithm.ts')

  const makeTrack = (id, name, singer, interval = '03:45', source = 'wy') => ({
    id,
    name,
    singer,
    source,
    interval,
    meta: { songId: id, albumName: '专辑', picUrl: 'https://img.test/a.jpg', qualitys: [], _qualitys: { flac: { size: '20M' } } },
  })

  const profile = algo.buildMobileProfile({
    referenceTracks: [
      { id: 'wy_1', name: '晴天', singer: '周杰伦', interval: '04:29' },
      { id: 'wy_2', name: '夜曲', singer: '周杰伦', interval: '03:46' },
      { id: 'wy_3', name: '红豆', singer: '王菲', interval: '04:15' },
    ],
    allOwnedTracks: [
      { id: 'wy_1', name: '晴天', singer: '周杰伦', interval: '04:29' },
    ],
    playHistory: [
      { id: 'wy_recent', name: '稻香', singer: '周杰伦', interval: '03:43' },
    ],
  })

  assert.equal(profile.isEmpty, false)
  assert.equal(profile.topArtists[0].name, '周杰伦')

  const candidates = [
    { musicInfo: makeTrack('wy_1', '晴天', '周杰伦'), reason: '已拥有应过滤', queryLabel: 'A', baseScore: 2 },
    { musicInfo: makeTrack('wy_recent', '稻香', '周杰伦'), reason: '近期听过应过滤', queryLabel: 'A', baseScore: 2 },
    { musicInfo: makeTrack('wy_blk', '七里香', '周杰伦'), reason: '屏蔽应过滤', queryLabel: 'A', baseScore: 2 },
    { musicInfo: makeTrack('wy_10', '花海', '周杰伦'), reason: '推荐1', queryLabel: 'A', baseScore: 1.4 },
    { musicInfo: makeTrack('wy_11', '枫', '周杰伦'), reason: '推荐2', queryLabel: 'A', baseScore: 1.3 },
    { musicInfo: makeTrack('wy_12', '搁浅', '周杰伦'), reason: '推荐3', queryLabel: 'A', baseScore: 1.2 },
    { musicInfo: makeTrack('wy_13', '匆匆那年', '王菲'), reason: '推荐4', queryLabel: 'B', baseScore: 1.1 },
    { musicInfo: makeTrack('wy_14', '富士山下', '陈奕迅'), reason: '推荐5', queryLabel: 'C', baseScore: 1.05 },
  ]

  const blocked = new Set([algo.trackSignature('七里香', '周杰伦')])
  const res = algo.scoreAndSelectRecommendations({
    candidates,
    profile,
    blockedSignatures: blocked,
    avoidRecent: true,
    variety: 'balanced',
    targetCount: 3,
    poolSize: 10,
  })

  const ids = res.items.map(i => i.id)
  assert.equal(ids.includes('wy_1'), false)
  assert.equal(ids.includes('wy_recent'), false)
  assert.equal(ids.includes('wy_blk'), false)
  assert.equal(res.items.length, 3)
  assert.equal(res.pool.length >= 1, true)
  // balanced 模式下单歌手在严格窗口中最多 2 首
  const jayCount = res.items.filter(i => i.musicInfo.singer === '周杰伦').length
  assert.equal(jayCount <= 2, true)

  const dismissed = algo.dismissRecommendationItem(res.items, res.pool, res.items[0].id)
  assert.ok(dismissed)
  assert.equal(dismissed.items.length, 3)
  assert.ok(dismissed.replacement)
  assert.equal(dismissed.items[0].id, dismissed.replacement.id)

  const restored = algo.restoreDismissedItem(dismissed.items, dismissed.pool, dismissed)
  assert.equal(restored.items[0].id, dismissed.removed.id)
  assert.equal(restored.pool[0].id, dismissed.replacement.id)
})

test('listening archive computes streaks, top tracks, split artists, and chart series across periods', () => {
  const archive = loadModules()('src/core/player/listeningArchive.ts')
  const ledger = {
    '2026-05-01': {
      seconds: 1800,
      tracks: {
        'track:1': { name: '夜曲', singer: '周杰伦', seconds: 1200 },
        'track:2': { name: '珊瑚海', singer: '周杰伦 / 梁心颐', seconds: 600 },
      },
    },
    '2026-05-02': {
      seconds: 3600,
      tracks: {
        'track:1': { name: '夜曲', singer: '周杰伦', seconds: 2400 },
        'track:3': { name: '红豆', singer: '王菲', seconds: 1200 },
      },
    },
    '2026-05-03': {
      seconds: 1200,
      tracks: {
        'track:3': { name: '红豆', singer: '王菲', seconds: 1200 },
      },
    },
    '2026-05-05': {
      seconds: 600,
      tracks: {
        'track:1': { name: '夜曲', singer: '周杰伦', seconds: 600 },
      },
    },
  }

  const now = new Date(2026, 4, 5) // 2026-05-05
  const week = archive.buildListeningArchive(ledger, 'week', now)
  assert.equal(week.totalSeconds, 7200)
  assert.equal(week.hoursText, '2.0')
  assert.equal(week.activeDays, 4)
  assert.equal(week.longestStreak, 3)
  assert.equal(week.currentStreak, 1)
  assert.equal(week.busiestDay.date, '2026-05-02')
  assert.equal(week.topTracks[0].name, '夜曲')
  assert.equal(week.topTracks[0].seconds, 4200)
  assert.equal(week.topArtists[0].name, '周杰伦')
  assert.equal(week.series.length, 7)

  const year = archive.buildListeningArchive(ledger, 'year', now)
  assert.equal(year.series.length, 5)
  assert.equal(year.series[4].label, '5月')
  assert.equal(year.series[4].seconds, 7200)
})

test('cache manager aggregates breakdown and clears selected or all rebuildable caches safely', async () => {
  const cleared = []
  const mod = loadModules({
    '@/plugins/storage': { getAllKeys: async () => [] },
    '@/config/constant': { storageDataPrefix: { musicUrl: '@music_url_' } },
    '@/utils/data': { clearLyric: async () => {}, clearMusicUrl: async () => {}, clearOtherSource: async () => {}, getMetaCache: async () => ({ otherSourceKeys: [], lyricKeys: [] }) },
    '@/utils/nativeModules/cache': { clearAppCache: async () => {}, getAppCacheSize: async () => 0 },
    '@/plugins/player/utils': { clearCache: async () => {}, getCacheSize: async () => 0 },
    '@/core/music/audioCacheIndex': { clearAudioCacheIndex: async () => {}, getAudioCacheTrackCount: async () => 0 },
    '@/core/recommendation/store': { clearRecommendationCache: async () => {}, getRecommendationCacheUsage: async () => ({ bytes: 0, count: 0 }) },
  })('src/core/cacheManager.ts')

  const deps = {
    getAppCacheSize: async () => 1024 * 100,
    getAudioCacheSize: async () => 1024 * 500,
    getAllKeys: async () => ['@music_url_a', '@music_url_b', '@user_list_keep'],
    getMetaCache: async () => ({ otherSourceKeys: ['o1'], lyricKeys: ['l1', 'l2'] }),
    getRecommendationCacheUsage: async () => ({ bytes: 2048, count: 12 }),
    clearAppCache: async () => { cleared.push('app') },
    clearAudioCache: async () => { cleared.push('audio') },
    clearMusicUrl: async (keys) => { cleared.push(['url', keys.length]) },
    clearLyric: async (keys) => { cleared.push(['lyric', keys.length]) },
    clearOtherSource: async (keys) => { cleared.push(['other', keys.length]) },
    clearRecommendationCache: async () => { cleared.push('rec') },
  }

  const info = await mod.inspectCacheBreakdown(deps)
  assert.equal(info.totalBytes, 1024 * 600 + 2048)
  assert.equal(info.musicUrlCount, 2)
  assert.equal(info.lyricCount, 2)
  assert.equal(info.otherSourceCount, 1)
  assert.equal(info.recommendationCount, 12)

  await mod.clearCacheCategory('recommendation', info, deps)
  assert.deepEqual(cleared, ['rec'])

  cleared.length = 0
  await mod.clearCacheCategory('all', info, deps)
  assert.equal(cleared.length, 6)
  assert.ok(cleared.includes('app'))
  assert.ok(cleared.includes('audio'))
  assert.ok(cleared.includes('rec'))
})
