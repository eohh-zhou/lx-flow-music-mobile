const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

test('isSuspiciousCrossPlatformAudioUrl catches Kuwo->QQ Music misrouting without false positives on KG/TX/WY', () => {
  const guard = loadModules()('src/core/music/sourceGuard.ts')

  // Poisoned Kuwo -> QQ Music stream URLs
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('kw', 'https://isure6.stream.qqmusic.qq.com/M800003sfQsV1zXeLH.mp3'),
    true
  )
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('kw', 'http://ws.stream.qqmusic.qq.com/F00000123.flac'),
    true
  )

  // Real Kuwo stream URLs must pass
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('kw', 'https://car-lv.kuwo.cn/abc/RS01000OFRW930kDDb.flac'),
    false
  )

  // Non-Kuwo sources (tx / kg / wy) must NEVER be flagged as Kuwo cross-platform bugs
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('tx', 'https://isure6.stream.qqmusic.qq.com/M800003sfQsV1zXeLH.mp3'),
    false
  )
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('kg', 'https://v3-32-yp-qqmusic.a.bdycdn.cn/abc.flac'),
    false
  )
  assert.equal(
    guard.isSuspiciousCrossPlatformAudioUrl('wy', 'https://m801.music.126.net/abc.mp3'),
    false
  )

  // Empty / invalid URLs safely return false
  assert.equal(guard.isSuspiciousCrossPlatformAudioUrl('kw', ''), false)
  assert.equal(guard.isSuspiciousCrossPlatformAudioUrl('kw', 'not-a-url'), false)
})

test('pickKuwoRetryQuality retries flac24bit only when current quality is lower and song + API support it', () => {
  const guard = loadModules()('src/core/music/sourceGuard.ts')

  assert.equal(
    guard.pickKuwoRetryQuality('flac', { flac24bit: { size: '67MB' }, flac: { size: '40MB' } }, ['128k', '320k', 'flac', 'flac24bit']),
    'flac24bit'
  )
  assert.equal(
    guard.pickKuwoRetryQuality('flac24bit', { flac24bit: { size: '67MB' } }, ['flac24bit']),
    null
  )
  assert.equal(
    guard.pickKuwoRetryQuality('320k', { '320k': { size: '6MB' } }, ['128k', '320k', 'flac24bit']),
    null
  )
  assert.equal(
    guard.pickKuwoRetryQuality('320k', { flac24bit: { size: '67MB' } }, ['128k', '320k']),
    null
  )
})

test('mobile QUALITY_RANK includes flac24bit and both desktop/mobile wire sourceGuard + safe singer match', () => {
  const mobileRoot = path.resolve(__dirname, '..')
  const desktopRoot = path.resolve(mobileRoot, '..')

  const mobileUtils = fs.readFileSync(path.join(mobileRoot, 'src/core/music/utils.ts'), 'utf8')
  assert.match(mobileUtils, /QUALITY_RANK[\s\S]*'flac24bit'/)
  assert.match(mobileUtils, /isSuspiciousCrossPlatformAudioUrl/)
  assert.match(mobileUtils, /pickKuwoRetryQuality/)

  const mobileOnline = fs.readFileSync(path.join(mobileRoot, 'src/core/music/online.ts'), 'utf8')
  assert.match(mobileOnline, /isSuspiciousCrossPlatformAudioUrl/)
  assert.match(mobileOnline, /'flac24bit'/)

  const mobileSdk = fs.readFileSync(path.join(mobileRoot, 'src/utils/musicSdk/index.js'), 'utf8')
  assert.match(mobileSdk, /Boolean\(singer\)/)

  // Only verify sibling desktop workspace when running inside the monorepo checkout
  const desktopUtilsPath = path.join(desktopRoot, 'src/renderer/core/music/utils.ts')
  if (fs.existsSync(desktopUtilsPath)) {
    const desktopUtils = fs.readFileSync(desktopUtilsPath, 'utf8')
    assert.match(desktopUtils, /isSuspiciousCrossPlatformAudioUrl/)
    assert.match(desktopUtils, /pickKuwoRetryQuality/)

    const desktopOnline = fs.readFileSync(path.join(desktopRoot, 'src/renderer/core/music/online.ts'), 'utf8')
    assert.match(desktopOnline, /isSuspiciousCrossPlatformAudioUrl/)

    const desktopSdk = fs.readFileSync(path.join(desktopRoot, 'src/renderer/utils/musicSdk/index.js'), 'utf8')
    assert.match(desktopSdk, /Boolean\(singer\)/)
  }
})
