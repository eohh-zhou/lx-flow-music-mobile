const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

function createHarness(overrides = {}) {
  const requests = []
  const httpFetch = (url, options = {}) => {
    requests.push({ url, options })
    if (overrides.httpFetch) return overrides.httpFetch(url, options)
    return { promise: Promise.resolve({ statusCode: 200, body: {} }) }
  }

  const wyUserApi = {
    async getUid() {
      return '889900'
    },
    async getUserPlaylists() {
      return []
    },
    ...(overrides.wyUserApi || {}),
  }

  const wyMusicDetailApi = {
    async getList() {
      return { list: [] }
    },
    ...(overrides.wyMusicDetailApi || {}),
  }

  const load = loadModules({
    './request': { httpFetch },
    './index': {
      formatPlayCount(num) {
        const n = Number(num || 0)
        return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n)
      },
    },
    './musicSdk/wy/user': { default: wyUserApi, ...wyUserApi },
    './musicSdk/wy/utils/crypto': {
      weapi(data) {
        return { params: JSON.stringify(data), encSecKey: 'mock' }
      },
    },
    './musicSdk/wy/musicDetail': { default: wyMusicDetailApi, ...wyMusicDetailApi },
  })

  const mod = load('src/utils/accountPlaylists.ts')
  mod.clearAccountPlaylistsCache()
  return { mod, requests }
}

test('pickFirstTrackCover prefers first song cover, falls back across first tracks, and normalizes URLs', () => {
  const { mod } = createHarness()

  assert.equal(mod.pickFirstTrackCover([]), '')
  assert.equal(mod.pickFirstTrackCover(null), '')

  assert.equal(
    mod.pickFirstTrackCover([
      { meta: { picUrl: 'http://p1.music.126.net/first.jpg' } },
      { meta: { picUrl: 'https://p1.music.126.net/second.jpg' } },
    ]),
    'https://p1.music.126.net/first.jpg'
  )

  assert.equal(
    mod.pickFirstTrackCover([
      { meta: { picUrl: '' } },
      { al: { picUrl: '//y.gtimg.cn/music/photo_new/T002R500x500M000abc.jpg' } },
    ]),
    'https://y.gtimg.cn/music/photo_new/T002R500x500M000abc.jpg'
  )

  assert.equal(
    mod.pickFirstTrackCover([{ meta: { picUrl: '/storage/emulated/0/Music/cover.jpg' } }]),
    '/storage/emulated/0/Music/cover.jpg'
  )
  assert.equal(
    mod.pickFirstTrackCover([{ img: 'file:///cache/cover.png' }]),
    'file:///cache/cover.png'
  )
})

test('isPlaceholderPlaylistCover distinguishes placeholder images from real album art', () => {
  const { mod } = createHarness()

  assert.equal(mod.isPlaceholderPlaylistCover(''), true)
  assert.equal(mod.isPlaceholderPlaylistCover('https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg'), true)
  assert.equal(mod.isPlaceholderPlaylistCover('https://y.gtimg.cn/music/photo_new/T002R300x300M000.jpg'), true)
  assert.equal(
    mod.isPlaceholderPlaylistCover('https://y.gtimg.cn/music/photo_new/T002R500x500M000001abcde.jpg'),
    false
  )
  assert.equal(
    mod.isPlaceholderPlaylistCover('https://p2.music.126.net/realAlbumCover123/999999999.jpg'),
    false
  )
})

test('splitAccountPlaylists separates created vs collected and pins liked playlists first', () => {
  const { mod } = createHarness()
  const result = mod.splitAccountPlaylists([
    { id: '1', rawId: '1', source: 'tx', name: '通勤歌单', author: 'A', img: '', desc: '', playCount: 0, trackCount: 5, subscribed: false },
    { id: '2', rawId: '2', source: 'tx', name: '我喜欢', author: 'A', img: '', desc: '', playCount: 0, trackCount: 20, subscribed: false },
    { id: '3', rawId: '3', source: 'tx', name: '收藏歌单', author: 'B', img: '', desc: '', playCount: 0, trackCount: 10, subscribed: true },
  ])

  assert.deepEqual(
    Array.from(result.created, (p) => p.name),
    ['我喜欢', '通勤歌单']
  )
  assert.deepEqual(
    Array.from(result.collected, (p) => p.name),
    ['收藏歌单']
  )
})

test('mapQQRawSongToOldInfo formats high-res album art, singers, interval, and qualities', () => {
  const { mod } = createHarness()
  const mapped = mod.mapQQRawSongToOldInfo({
    id: 101,
    mid: '001SongMid',
    title: '夜曲',
    singer: [{ name: '周杰伦' }, { name: '合唱' }],
    album: { id: 9, mid: '002AlbumMid', name: '十一月的萧邦' },
    interval: 226,
    file: { media_mid: '003MediaMid', size_128mp3: 3200000, size_flac: 28000000 },
  })

  assert.equal(mapped.name, '夜曲')
  assert.equal(mapped.singer, '周杰伦、合唱')
  assert.equal(mapped.albumName, '十一月的萧邦')
  assert.equal(mapped.interval, '03:46')
  assert.equal(mapped.img, 'https://y.gtimg.cn/music/photo_new/T002R500x500M000002AlbumMid.jpg')
  assert.deepEqual(
    Array.from(mapped.types, (t) => t.type),
    ['128k', 'flac']
  )
})

test('fetchQQAccountPlaylists merges created and collected, filters qzone, and hydrates first-track covers into cache', async () => {
  const cookie = 'uin=o123456789; qm_keyst=Q_H_L_validtoken123456; p_skey=abc'
  const { mod } = createHarness({
    httpFetch(url, options) {
      if (url.includes('fcg_user_created_diss')) {
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 0,
              data: {
                disslist: [
                  { dirid: 201, tid: 778899, diss_name: '我喜欢', song_cnt: 35, diss_cover: 'https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg' },
                  { dirid: 10, tid: 112233, diss_name: '空间背景音乐', song_cnt: 3 },
                  { dirid: 12, tid: 223344, diss_name: '深夜歌单', song_cnt: 12, diss_cover: '' },
                ],
              },
            },
          }),
        }
      }
      if (url.includes('fcg_get_profile_order_asset')) {
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 0,
              data: {
                cdlist: [
                  { dissid: 556677, dissname: '宝藏华语', songnum: 48, logo: 'http://y.gtimg.cn/old.jpg', nickname: '精选君' },
                  // Duplicate tid should be deduplicated
                  { dissid: 223344, dissname: '深夜歌单', songnum: 12 },
                ],
              },
            },
          }),
        }
      }
      if (url.includes('musicu.fcg')) {
        const param = options.body.req_0.param
        const albumMid = param.disstid === 778899 ? '00LikeFirst' : param.disstid === 223344 ? '00NightFirst' : '00CollectFirst'
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 0,
              req_0: {
                code: 0,
                data: {
                  songlist: [{ id: 1, mid: 'm1', title: 'First', album: { mid: albumMid } }],
                },
              },
            },
          }),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  const list = await mod.fetchQQAccountPlaylists(cookie, true)
  assert.deepEqual(
    list.map((p) => ({ id: p.id, name: p.name, subscribed: p.subscribed })),
    [
      { id: 'qqaccount_201_778899', name: '我喜欢', subscribed: false },
      { id: 'qqaccount_12_223344', name: '深夜歌单', subscribed: false },
      { id: 'qqaccount_556677_556677', name: '宝藏华语', subscribed: true },
    ]
  )

  const updated = new Map()
  await mod.hydrateQQPlaylistFirstCovers(list, cookie, (id, cover) => updated.set(id, cover), 2)
  assert.equal(
    updated.get('qqaccount_201_778899'),
    'https://y.gtimg.cn/music/photo_new/T002R500x500M00000LikeFirst.jpg'
  )
  assert.equal(
    updated.get('qqaccount_12_223344'),
    'https://y.gtimg.cn/music/photo_new/T002R500x500M00000NightFirst.jpg'
  )
  assert.equal(
    updated.get('qqaccount_556677_556677'),
    'https://y.gtimg.cn/music/photo_new/T002R500x500M00000CollectFirst.jpg'
  )

  // Cached playlist list must automatically reflect hydrated first-track covers
  const cached = mod.getCachedAccountPlaylists('tx', cookie)
  assert.equal(
    cached[0].img,
    'https://y.gtimg.cn/music/photo_new/T002R500x500M00000LikeFirst.jpg'
  )
})

test('fetchQQAccountPlaylistDetail falls back from MusicU to legacy cdinfo endpoint and sets first-track cover', async () => {
  const cookie = 'uin=o123456789; qm_keyst=Q_H_L_validtoken123456'
  const { mod } = createHarness({
    httpFetch(url) {
      if (url.includes('musicu.fcg')) {
        return { promise: Promise.reject(new Error('musicu temporary failure')) }
      }
      if (url.includes('fcg_ucc_getcdinfo_byids_cp.fcg')) {
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 0,
              cdlist: [
                {
                  dissname: '复古粤语',
                  nickname: '电台',
                  songnum: 1,
                  logo: 'https://y.gtimg.cn/mediastyle/y/img/cover_love_300.jpg',
                  songlist: [
                    {
                      songid: 88,
                      songmid: '00FallbackMid',
                      songname: '海阔天空',
                      singer: [{ name: 'Beyond' }],
                      albummid: '00BeyondAlbum',
                      albumname: '乐与怒',
                      interval: 325,
                    },
                  ],
                },
              ],
            },
          }),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  const detail = await mod.fetchQQAccountPlaylistDetail('201_778899', cookie)
  assert.equal(detail.source, 'tx')
  assert.equal(detail.list.length, 1)
  assert.equal(detail.list[0].name, '海阔天空')
  assert.equal(
    detail.info.img,
    'https://y.gtimg.cn/music/photo_new/T002R500x500M00000BeyondAlbum.jpg'
  )
})

test('fetchWyAccountPlaylists and hydrateWyPlaylistFirstCovers resolve first-track covers with trackIds fallback', async () => {
  const cookie = 'MUSIC_U=abcdef1234567890; __csrf=xyz789'
  const { mod } = createHarness({
    wyUserApi: {
      async getUid() {
        return '10001'
      },
      async getUserPlaylists() {
        return [
          {
            id: 3001,
            name: '夜晚自习室',
            userId: 10001,
            trackCount: 15,
            coverImgUrl: 'http://p1.music.126.net/custom_cover.jpg',
            creator: { nickname: '我', userId: 10001 },
            subscribed: false,
          },
          {
            id: 3002,
            name: '我喜欢的音乐',
            userId: 10001,
            trackCount: 80,
            coverImgUrl: 'http://p1.music.126.net/old_liked.jpg',
            creator: { nickname: '我', userId: 10001 },
            subscribed: false,
          },
          {
            id: 3003,
            name: '收藏的爵士',
            userId: 99999,
            trackCount: 24,
            coverImgUrl: 'http://p1.music.126.net/old_jazz.jpg',
            creator: { nickname: '爵士达人', userId: 99999 },
            subscribed: true,
          },
        ]
      },
    },
    httpFetch(url, options) {
      if (url.includes('/weapi/v3/playlist/detail')) {
        const reqData = JSON.parse(options.form.params)
        if (reqData.id === '3002') {
          return {
            promise: Promise.resolve({
              statusCode: 200,
              body: {
                code: 200,
                playlist: {
                  tracks: [{ id: 1, al: { picUrl: 'http://p2.music.126.net/liked_song1.jpg' } }],
                },
              },
            }),
          }
        }
        // Simulate tracks missing, fallback to trackIds -> musicDetailApi.getList
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 200,
              playlist: {
                tracks: [],
                trackIds: [{ id: Number(reqData.id) * 10 }],
              },
            },
          }),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
    wyMusicDetailApi: {
      async getList(ids) {
        return {
          list: [{ img: `https://p3.music.126.net/detail_${ids[0]}.jpg` }],
        }
      },
    },
  })

  const { uid, list } = await mod.fetchWyAccountPlaylists(cookie, null, true)
  assert.equal(uid, '10001')
  assert.deepEqual(
    list.map((p) => ({ id: p.id, name: p.name, subscribed: p.subscribed })),
    [
      { id: '3002', name: '我喜欢的音乐', subscribed: false },
      { id: '3001', name: '夜晚自习室', subscribed: false },
      { id: '3003', name: '收藏的爵士', subscribed: true },
    ]
  )

  const updated = new Map()
  await mod.hydrateWyPlaylistFirstCovers(list, cookie, (id, cover) => updated.set(id, cover), 2)
  assert.equal(updated.get('3002'), 'https://p2.music.126.net/liked_song1.jpg')
  assert.equal(updated.get('3001'), 'https://p3.music.126.net/detail_30010.jpg')
  assert.equal(updated.get('3003'), 'https://p3.music.126.net/detail_30030.jpg')

  const cached = mod.getCachedAccountPlaylists('wy', cookie)
  assert.equal(cached[0].img, 'https://p2.music.126.net/liked_song1.jpg')
})

test('Online, Mine, MyList drawer, MyPlaylist and SDK files uphold accordion playlist UX and first-track cover contracts', () => {
  const onlineSrc = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/Online.tsx'), 'utf8')
  assert.match(onlineSrc, /AccountPlaylistSection/)
  assert.match(onlineSrc, /SonglistDetail/)

  const sectionSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/AccountPlaylistSection.tsx'),
    'utf8'
  )
  assert.match(sectionSrc, /QQ 音乐在线歌单/)
  assert.match(sectionSrc, /网易云音乐在线歌单/)
  assert.match(sectionSrc, /accessibilityState=\{\{\s*expanded\s*\}\}/)
  assert.match(sectionSrc, /hydrateQQPlaylistFirstCovers/)
  assert.match(sectionSrc, /hydrateWyPlaylistFirstCovers/)
  assert.match(sectionSrc, /<Image\s+url=\{item\.img\}/)

  const mineSrc = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/Mine.tsx'), 'utf8')
  assert.match(mineSrc, /accessibilityState=\{\{\s*expanded:\s*playlistsExpanded\s*\}\}/)
  assert.match(mineSrc, /covers\[list\.id\]/)
  assert.match(mineSrc, /<Image\s+url=\{covers\[list\.id\]\}/)

  const snapshotSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/useLibrarySnapshot.ts'),
    'utf8'
  )
  assert.match(snapshotSrc, /pickFirstTrackCover/)
  assert.match(snapshotSrc, /covers/)

  const drawerListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MyList/List.tsx'),
    'utf8'
  )
  assert.match(drawerListSrc, /pickFirstTrackCover/)
  assert.match(drawerListSrc, /<Image\s+url=\{cover\}/)

  const myPlaylistSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/MyPlaylist/index.tsx'),
    'utf8'
  )
  assert.match(myPlaylistSrc, /AccountPlaylistSection/)
  assert.match(myPlaylistSrc, /SonglistDetail/)

  const txSongListSrc = fs.readFileSync(path.join(mobileRoot, 'src/utils/musicSdk/tx/songList.js'), 'utf8')
  assert.match(txSongListSrc, /qqaccount_/)
  assert.match(txSongListSrc, /fetchQQAccountPlaylistDetail/)

  const wySongListSrc = fs.readFileSync(path.join(mobileRoot, 'src/utils/musicSdk/wy/songList.js'), 'utf8')
  assert.match(wySongListSrc, /settingState\.setting\['common\.wy_cookie'\]/)
  assert.match(wySongListSrc, /list\?\.\[0\]\?\.img/)
})

test('fetchQQDailyRecommend queries dirid 202 via MusicU and maps personalized daily songs', async () => {
  const cookie = 'uin=o987654321; qm_keyst=Q_H_L_validtoken999999'
  let seenParam = null
  const { mod } = createHarness({
    httpFetch(url, options) {
      if (url.includes('musicu.fcg')) {
        seenParam = options.body.req_0.param
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 0,
              req_0: {
                code: 0,
                data: {
                  dirinfo: { dissname: '今日私享', picurl: 'http://y.gtimg.cn/daily.jpg' },
                  total_song_num: 1,
                  songlist: [
                    {
                      songInfo: {
                        id: 1001,
                        mid: '00DailySongMid',
                        title: '富士山下',
                        interval: 258,
                        singer: [{ name: '陈奕迅' }],
                        album: { id: 2002, mid: '00AlbumMid', name: 'What\'s Going On...?' },
                        file: { media_mid: '00DailySongMid', size_320mp3: 9000000 },
                      },
                    },
                  ],
                },
              },
            },
          }),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    },
  })

  const res = await mod.fetchQQDailyRecommend(cookie)
  assert.equal(seenParam.dirid, 202)
  assert.equal(seenParam.enc_host_uin, '987654321')
  assert.equal(res.info.name, '今日私享')
  assert.equal(res.info.img, 'https://y.gtimg.cn/daily.jpg')
  assert.equal(res.list.length, 1)
  assert.equal(res.list[0].name, '富士山下')
  assert.equal(res.list[0].singer, '陈奕迅')
  assert.equal(res.list[0].songmid, '00DailySongMid')
})
