const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')

const load = loadModules()
const annual = load('src/core/player/annualReport.ts')

const makeRichLedger = () => ({
  '2025-11-20': {
    seconds: 900,
    tracks: {
      tx_old: { name: '旧年时光', singer: '林俊杰', source: 'tx', seconds: 900, plays: 4, completed: 4 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 20 ? 900 : 0)),
  },
  '2026-03-15': {
    seconds: 1200,
    tracks: {
      tx_spring: { name: '春风十里 (Live)', singer: '鹿先森乐队', source: 'tx', seconds: 1200, plays: 5, completed: 4 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 9 ? 1200 : 0)),
  },
  '2026-07-08': {
    seconds: 1800,
    tracks: {
      wy_summer: { name: '夏夜星河', singer: '陈奕迅 / 王菲', source: 'wy', seconds: 1800, plays: 7, completed: 6 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 15 ? 1800 : 0)),
  },
  '2026-10-01': {
    seconds: 2400,
    tracks: {
      tx_hero: { name: '夜曲星河', singer: '周杰伦', source: 'tx', seconds: 1800, plays: 8, completed: 8 },
      bili_bgm: { name: '星河漫步 Ver.', singer: '周杰伦', source: 'bili', seconds: 600, plays: 3, completed: 3 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 2 ? 1500 : h === 22 ? 900 : 0)),
  },
  '2026-10-02': {
    seconds: 1500,
    tracks: {
      tx_hero: { name: '夜曲星河', singer: '周杰伦', source: 'tx', seconds: 1500, plays: 6, completed: 6 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 2 ? 900 : h === 21 ? 600 : 0)),
  },
  '2026-10-03': {
    seconds: 1000,
    tracks: {
      wy_summer: { name: '夏夜星河', singer: '陈奕迅 / 王菲', source: 'wy', seconds: 1000, plays: 4, completed: 4 },
    },
    hours: Array.from({ length: 24 }, (_, h) => (h === 22 ? 1000 : 0)),
  },
})

test('getAvailableAnnualYears extracts active years descending and keeps current year fallback', () => {
  const years = annual.getAvailableAnnualYears(makeRichLedger())
  assert.ok(years.includes('2026'))
  assert.ok(years.includes('2025'))
  assert.ok(years.indexOf('2026') < years.indexOf('2025'))

  const emptyYears = annual.getAvailableAnnualYears({})
  assert.equal(emptyYears.length, 1)
  assert.equal(emptyYears[0], String(new Date().getFullYear()))
})

test('buildMobileAnnualReport computes accurate totals, calendar, seasons, late-night moment, keywords, sources, personality and achievements', () => {
  const coverByTrackId = new Map([
    ['tx:tx_hero', 'https://img.example/hero.jpg'],
    ['wy_summer', 'https://img.example/summer.jpg'],
  ])
  const coverByArtist = new Map([['鹿先森乐队', 'https://img.example/spring.jpg']])

  const report = annual.buildMobileAnnualReport(makeRichLedger(), '2026', {
    coverByTrackId,
    coverByArtist,
  })

  assert.equal(report.year, '2026')
  assert.equal(report.hasData, true)
  assert.equal(report.totalSeconds, 1200 + 1800 + 2400 + 1500 + 1000)
  assert.equal(report.totalMinutes, Math.round(7900 / 60))
  assert.equal(report.activeDays, 5)
  assert.equal(report.longestStreak, 3)
  assert.equal(report.firstDate, '2026-03-15')
  assert.equal(report.lastDate, '2026-10-03')
  assert.ok(report.companionDays >= 200)
  assert.equal(report.peakMonth, 10)
  assert.equal(report.emptyMonths, 9)
  assert.equal(report.months.length, 12)

  // Heatmap covers all 12 months (365 days in 2026)
  assert.equal(report.heatmapByMonth.length, 12)
  const totalHeatDays = report.heatmapByMonth.reduce((sum, m) => sum + m.length, 0)
  assert.equal(totalHeatDays, 365)
  const oct1 = report.heatmapByMonth[9].find((d) => d.date === '2026-10-01')
  assert.ok(oct1 && oct1.level === 4)

  // Seasons & dominant season
  assert.equal(report.seasons.length, 4)
  assert.equal(report.dominantSeason.key, 'autumn')
  assert.equal(report.dominantSeason.topTrackName, '夜曲星河')

  // Late night & 24h peak
  assert.equal(report.hours.length, 24)
  assert.equal(report.peakHour, 2)
  assert.ok(report.lateNightHighlight && report.lateNightHighlight.hasLateNight)
  assert.equal(report.lateNightHighlight.hour, 2)
  assert.equal(report.lateNightHighlight.trackName, '夜曲星河')

  // Top tracks & cover fallback
  assert.equal(report.topTracks[0].name, '夜曲星河')
  assert.equal(report.topTracks[0].cover, 'https://img.example/hero.jpg')
  assert.equal(report.topTracks[0].firstDate, '2026-10-01')
  const springTrack = report.topTracks.find((t) => t.id === 'tx_spring')
  assert.ok(springTrack && springTrack.cover === 'https://img.example/spring.jpg')

  // Multi-artist splitting
  const artistNames = report.topArtists.map((a) => a.name)
  assert.equal(artistNames[0], '周杰伦')
  assert.ok(artistNames.includes('陈奕迅'))
  assert.ok(artistNames.includes('王菲'))

  // Keywords filter out stop-words like Live / Ver
  assert.ok(report.keywords.length > 0)
  const kwWords = report.keywords.map((k) => k.word.toLowerCase())
  assert.equal(kwWords.includes('live'), false)
  assert.equal(kwWords.includes('ver'), false)
  assert.ok(report.keywords.some((k) => k.word.includes('星河')))

  // Cross-source roaming
  assert.equal(report.sources.length, 3)
  assert.equal(report.sources[0].source, 'tx')

  // Achievements & MBTI personality
  assert.ok(report.achievements.length >= 2 && report.achievements.length <= 4)
  assert.match(report.personality.code, /^[A-Z]{4}$/)
  assert.equal(report.personality.dimensions.length, 3)
  assert.ok(report.personality.musicAge >= 14 && report.personality.musicAge <= 45)
})

test('buildMobileAnnualReport degrades cleanly on an empty year without crashing', () => {
  const empty = annual.buildMobileAnnualReport({}, '2024')
  assert.equal(empty.year, '2024')
  assert.equal(empty.hasData, false)
  assert.equal(empty.totalMinutes, 0)
  assert.equal(empty.lateNightHighlight, null)
  assert.equal(empty.months.length, 12)
  assert.equal(empty.seasons.length, 4)
  assert.ok(empty.achievements.length >= 1)
  assert.match(empty.personality.code, /^[A-Z]{4}$/)
})

test('Mobile annual report components & entries satisfy UX, BGM, poster and Yoga layout contracts', () => {
  const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8')
  const modalSrc = read('src/screens/Home/Views/ListeningArchive/AnnualReportModal.tsx')
  const posterSrc = read('src/screens/Home/Views/ListeningArchive/AnnualPosterModal.tsx')
  const discoverySrc = read('src/screens/Home/Views/Discovery.tsx')
  const archiveSrc = read('src/screens/Home/Views/ListeningArchive/index.tsx')

  // All 12 slides exist & no negative Yoga gap
  for (const slideId of [
    "'cover'",
    "'time'",
    "'calendar'",
    "'seasons'",
    "'rhythm'",
    "'artist_hero'",
    "'artists_top'",
    "'song_hero'",
    "'top_tracks'",
    "'journey'",
    "'achievements'",
    "'finale'",
  ]) {
    assert.ok(modalSrc.includes(`id: ${slideId}`), `Missing slide ${slideId}`)
  }
  assert.equal(/gap:\s*-/.test(modalSrc), false, 'Yoga does not support negative gap')
  assert.ok(modalSrc.includes('onLayout'), 'Modal viewport should track measured layout height for exact paging')
  assert.ok(modalSrc.includes('handleToggleBgm'), 'BGM toggle should be present')
  assert.ok(modalSrc.includes('pause()'), 'Closing modal should pause BGM started by report')
  assert.equal(modalSrc.includes('一键收藏为我的歌单'), false, 'Should not include unchecked save-to-playlist feature')

  // Poster supports privacy toggle & save to gallery
  assert.ok(posterSrc.includes('showNames'))
  assert.ok(posterSrc.includes('PictureDir') && posterSrc.includes('LX-Flow-Music'))
  assert.ok(posterSrc.includes('Share.share'))

  // Both Discovery and ListeningArchive mount AnnualReportModal with prominent entry
  assert.ok(discoverySrc.includes('AnnualReportModal'))
  assert.ok(discoverySrc.includes('年度报告'))
  assert.ok(archiveSrc.includes('AnnualReportModal'))
  assert.ok(archiveSrc.includes('getAvailableAnnualYears'))
  assert.ok(archiveSrc.includes('年度听歌报告已生成'))
})
