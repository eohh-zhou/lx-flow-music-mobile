const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

const makeTrack = (id, name, singer, source = 'tx') => ({
  id,
  name,
  singer,
  source,
  interval: '03:45',
  meta: {
    songId: id,
    albumName: 'Test Album',
    picUrl: `https://example.test/${id}.jpg`,
    qualitys: [{ type: '320k', size: '8M' }],
    _qualitys: { '320k': { size: '8M' } },
  },
})

test('interleaveRoamTracks mixes buckets, deduplicates, respects blocked list, avoids artist clumping, and applies feedback', () => {
  const engine = loadModules()('src/core/roam/engine.ts')
  const feedback = engine.createRoamFeedbackState()
  engine.recordRoamLikeFeedback(feedback, '孙燕姿')
  engine.recordRoamSkipFeedback(feedback, '陈奕迅', 2)

  const seen = new Set([engine.buildRoamSignature('已经听过', '周杰伦')])
  const blocked = new Set([engine.buildRoamSignature('不想再听', '林俊杰')])

  const buckets = [
    {
      tag: 'QQ 猜你喜欢',
      weight: 1,
      tracks: [
        makeTrack('q1', '富士山下', '陈奕迅', 'tx'),
        makeTrack('q2', '已经听过 (Live)', '周杰伦', 'tx'),
        makeTrack('q3', '遇见', '孙燕姿', 'tx'),
        makeTrack('q4', '绿光', '孙燕姿', 'tx'),
      ],
    },
    {
      tag: '网易云 FM',
      weight: 1,
      tracks: [
        makeTrack('w1', '不想再听', '林俊杰', 'wy'),
        makeTrack('w2', '遇见', '孙燕姿', 'wy'), // duplicate across platforms
        makeTrack('w3', '稻香', '周杰伦', 'wy'),
        makeTrack('w4', '晴天', '周杰伦', 'wy'),
      ],
    },
  ]

  const result = engine.interleaveRoamTracks({
    buckets,
    channelId: 'personal',
    seenSignatures: seen,
    blockedSignatures: blocked,
    feedback,
    limit: 10,
  })

  // Filtered out seen ('已经听过'), blocked ('不想再听'), and cross-platform duplicate ('遇见')
  const names = result.map((r) => r.musicInfo.name)
  assert.equal(names.includes('已经听过 (Live)'), false)
  assert.equal(names.includes('不想再听'), false)
  assert.equal(names.filter((n) => n === '遇见').length, 1)

  // Liked artist (孙燕姿) is ranked ahead of skipped artist (陈奕迅) inside the QQ bucket
  assert.equal(names[0], '遇见')

  // No two consecutive tracks from the same primary artist when alternatives exist
  for (let i = 1; i < result.length; i++) {
    const prevArtist = engine.extractPrimaryArtist(result[i - 1].musicInfo.singer)
    const curArtist = engine.extractPrimaryArtist(result[i].musicInfo.singer)
    if (i < result.length - 1) {
      assert.notEqual(prevArtist, curArtist)
    }
  }
})

test('fetchQQGuessYouLike and fetchWyPersonalFm normalize multi-platform radio responses', async () => {
  const qqLogin = loadModules()('src/utils/qqLogin.ts')
  const accountMod = loadModules({
    './qqLogin': qqLogin,
    './index': { formatPlayCount: (n) => String(n) },
    './musicSdk/wy/user': {},
    './musicSdk/wy/utils/crypto': { weapi: (data) => ({ params: JSON.stringify(data), encSecKey: 'k' }) },
    './musicSdk/wy/musicDetail': {
      filterList: async ({ songs }) =>
        songs.map((s) => ({
          id: `wy_${s.id}`,
          songmid: String(s.id),
          name: s.name,
          singer: (s.ar || []).map((a) => a.name).join('、'),
          source: 'wy',
          img: s.al?.picUrl || '',
        })),
    },
    './request': {
      httpFetch(url) {
        if (url.includes('musicu.fcg')) {
          return {
            promise: Promise.resolve({
              statusCode: 200,
              body: {
                code: 0,
                req_0: {
                  code: 0,
                  data: {
                    tracks: [
                      {
                        id: 11,
                        mid: '00Guess1',
                        title: '七里香',
                        interval: 299,
                        singer: [{ name: '周杰伦' }],
                        album: { id: 1, mid: '00Alb1', name: '七里香' },
                        file: { media_mid: '00Guess1', size_320mp3: 8000000 },
                      },
                    ],
                  },
                },
              },
            }),
          }
        }
        if (url.includes('/weapi/v1/radio/get')) {
          return {
            promise: Promise.resolve({
              statusCode: 200,
              body: {
                code: 200,
                data: [
                  {
                    id: 5566,
                    name: '夜曲',
                    duration: 226000,
                    artists: [{ name: '周杰伦' }],
                    album: { name: '十一月的萧邦', picUrl: 'https://p1.music.126.net/a.jpg' },
                  },
                ],
              },
            }),
          }
        }
        throw new Error(`Unexpected URL: ${url}`)
      },
    },
  })('src/utils/accountPlaylists.ts')

  const qqSongs = await accountMod.fetchQQGuessYouLike('uin=o123456789; qm_keyst=Q_H_L_token123', 1)
  assert.equal(qqSongs.length, 1)
  assert.equal(qqSongs[0].name, '七里香')
  assert.equal(qqSongs[0].songmid, '00Guess1')

  const wySongs = await accountMod.fetchWyPersonalFm('MUSIC_U=validtoken1234567890; _csrf=abc', 1)
  assert.equal(wySongs.length, 1)
  assert.equal(wySongs[0].name, '夜曲')
  assert.equal(wySongs[0].singer, '周杰伦')
})

test('Roam screen and 4-tab immersive navigation contracts hold', () => {
  const roamIdx = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/Roam/index.tsx'), 'utf8')
  assert.match(roamIdx, /useState<RoamChannelId>\('personal'\)/)
  assert.match(roamIdx, /pagingEnabled/)
  assert.doesNotMatch(roamIdx, /removeClippedSubviews/)
  assert.match(roamIdx, /ROAM_CHANNELS/)

  const roamCard = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/Roam/RoamCard.tsx'), 'utf8')
  assert.match(roamCard, /useLrcPlay/)
  assert.match(roamCard, /heartBurst/)
  assert.match(roamCard, /RoamProgressBar/)

  const verticalIdx = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Vertical/index.tsx'), 'utf8')
  assert.match(verticalIdx, /id !== 'nav_roam'/)

  const bottomNav = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Vertical/BottomNav.tsx'), 'utf8')
  assert.match(bottomNav, /active === 'nav_roam'/)

  const header = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Vertical/Header.tsx'), 'utf8')
  assert.match(header, /id === 'nav_roam'/)

  // Regression: Roam passes explicit musicInfo to Comment screen & restores light status bar on pop
  assert.match(roamIdx, /pushCommentScreen\(topId,\s*item\.musicInfo\)/)
  assert.match(roamIdx, /componentIdsUpdated/)

  // Regression: RoamProgressBar uses box-only + gesture dx to avoid Android child locationX jitter
  const roamProgress = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/Roam/RoamProgressBar.tsx'), 'utf8')
  assert.match(roamProgress, /pointerEvents="box-only"/)
  assert.match(roamProgress, /grantXRef\.current \+ g\.dx/)
})

test('Comment screen back button, error handling, and componentIds array contracts hold', () => {
  const commentHeader = fs.readFileSync(path.join(mobileRoot, 'src/screens/Comment/components/Header.tsx'), 'utf8')
  assert.doesNotMatch(commentHeader, /componentIds\.comment/)
  assert.match(commentHeader, /componentId/)
  assert.match(commentHeader, /pop\(targetId\)/)
  assert.match(commentHeader, /accessibilityLabel="返回"/)

  const commentIdx = fs.readFileSync(path.join(mobileRoot, 'src/screens/Comment/index.tsx'), 'utf8')
  assert.match(commentIdx, /musicInfo:\s*initialMusicInfo/)
  assert.match(commentIdx, /<Header componentId=\{componentId\} musicInfo=\{musicInfo\} \/>/)
  assert.match(commentIdx, /removeComponentId\(componentId\)/)

  const commentHot = fs.readFileSync(path.join(mobileRoot, 'src/screens/Comment/CommentHot.tsx'), 'utf8')
  const commentNew = fs.readFileSync(path.join(mobileRoot, 'src/screens/Comment/CommentNew.tsx'), 'utf8')
  assert.match(commentHot, /\?\.comment/)
  assert.match(commentHot, /\.catch\(\(\) =>/)
  assert.match(commentNew, /\?\.comment/)
  assert.match(commentNew, /\.catch\(\(\) =>/)

  const playDetailH = fs.readFileSync(path.join(mobileRoot, 'src/screens/PlayDetail/Horizontal/index.tsx'), 'utf8')
  assert.doesNotMatch(playDetailH, /componentIds\.comment/)
  assert.doesNotMatch(playDetailH, /ids\.comment/)

  const commonAction = fs.readFileSync(path.join(mobileRoot, 'src/store/common/action.ts'), 'utf8')
  assert.match(commonAction, /state\.componentIds\.some\(item => item\.id === id\)/)

  const mine = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/Mine.tsx'), 'utf8')
  assert.match(mine, /componentIdsUpdated/)
  assert.match(mine, /@\/navigation\/utils/)
  assert.match(mine, /setScreenStatusBarStyle/)

  const homeHeader = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Vertical/Header.tsx'), 'utf8')
  assert.match(homeHeader, /@\/navigation\/utils/)

  const addModal = fs.readFileSync(path.join(mobileRoot, 'src/components/MusicAddModal/index.tsx'), 'utf8')
  assert.match(addModal, /pendingInfoRef/)

  const roamService = fs.readFileSync(path.join(mobileRoot, 'src/core/roam/service.ts'), 'utf8')
  assert.match(roamService, /allowToggleSource:\s*false/)
})
