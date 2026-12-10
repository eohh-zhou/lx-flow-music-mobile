const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { loadModules } = require('./helpers.cjs')

const root = path.resolve(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const versionJson = JSON.parse(fs.readFileSync(path.join(root, 'publish/version.json'), 'utf8'))

test('Mobile release metadata matches repository owner, package name and publish/version.json', () => {
  assert.equal(pkg.name, 'lx-flow-music-mobile')
  assert.equal(pkg.author.name, 'eohh-zhou')
  assert.equal(versionJson.version, pkg.version)
  assert.ok(Number.isInteger(pkg.versionCode) && pkg.versionCode >= 6)
  assert.ok(Array.isArray(versionJson.history) && versionJson.history.length > 0)
})

test('getVersionInfo queries main branch, falls back through CDNs to GitHub Releases API', async () => {
  const seen = []
  const versionMod = loadModules({
    '../../package.json': pkg,
    '@/utils/request': {
      httpGet(url, _opts, cb) {
        seen.push(url)
        if (url.includes('api.github.com/repos/eohh-zhou/lx-flow-music-mobile/releases/latest')) {
          cb(null, { statusCode: 200 }, { tag_name: 'v0.6.0', body: 'New release notes' })
          return
        }
        cb(new Error('network_fail'), null, null)
      },
    },
    '@/utils/fs': {
      downloadFile: () => ({ jobId: 1, promise: Promise.resolve({ statusCode: 200, bytesWritten: 100 }) }),
      stopDownload: () => {},
      temporaryDirectoryPath: '/tmp/cache',
      unlink: async () => {},
    },
    '@/utils/nativeModules/utils': {
      getSupportedAbis: async () => ['arm64-v8a'],
      installApk: async () => {},
    },
    '@/config/constant': { APP_PROVIDER_NAME: 'com.lxflow.music.mobile.provider' },
  })('src/utils/version.js')

  const info = await versionMod.getVersionInfo()
  assert.equal(info.version, '0.6.0')
  assert.equal(info.desc, 'New release notes')
  assert.equal(seen[0], 'https://raw.githubusercontent.com/eohh-zhou/lx-flow-music-mobile/main/publish/version.json')
  assert.ok(seen.some(url => url.includes('cdn.jsdelivr.net/gh/eohh-zhou/lx-flow-music-mobile@main/publish/version.json')))
  assert.equal(
    versionMod.getApkDownloadUrl('0.5.0', 'arm64-v8a'),
    'https://github.com/eohh-zhou/lx-flow-music-mobile/releases/download/v0.5.0/lx-flow-music-mobile-v0.5.0-arm64-v8a.apk',
  )
})

test('downloadNewVersion verifies HTTP status, falls back to universal APK on 404, and triggers installApk', async () => {
  const downloadedUrls = []
  const unlinked = []
  const installed = []
  const versionMod = loadModules({
    '../../package.json': pkg,
    '@/utils/request': { httpGet: () => {} },
    '@/utils/fs': {
      downloadFile(url, savePath, opts) {
        downloadedUrls.push(url)
        opts.begin?.({ contentLength: 2048 })
        opts.progress?.({ contentLength: 2048, bytesWritten: 2048 })
        if (url.endsWith('-arm64-v8a.apk')) {
          return { jobId: 1, promise: Promise.resolve({ statusCode: 404, bytesWritten: 128 }) }
        }
        return { jobId: 2, promise: Promise.resolve({ statusCode: 200, bytesWritten: 2048 }) }
      },
      stopDownload: () => {},
      temporaryDirectoryPath: '/tmp/cache',
      unlink: async p => { unlinked.push(p) },
    },
    '@/utils/nativeModules/utils': {
      getSupportedAbis: async () => ['arm64-v8a'],
      installApk: async (filePath, authority) => { installed.push({ filePath, authority }) },
    },
    '@/config/constant': { APP_PROVIDER_NAME: 'com.lxflow.music.mobile.provider' },
  })('src/utils/version.js')

  await versionMod.downloadNewVersion('0.5.0')
  assert.equal(downloadedUrls.length, 2)
  assert.ok(downloadedUrls[0].endsWith('/lx-flow-music-mobile-v0.5.0-arm64-v8a.apk'))
  assert.ok(downloadedUrls[1].endsWith('/lx-flow-music-mobile-v0.5.0-universal.apk'))
  assert.ok(unlinked.length >= 2)
  assert.deepEqual(installed, [{
    filePath: '/tmp/cache/lx-flow-music-mobile.apk',
    authority: 'com.lxflow.music.mobile.provider',
  }])
})

test('Mobile WebDAV client trims surrounding whitespace and rejects empty password explicitly', async () => {
  const calls = []
  const settingState = {
    setting: {
      'sync.webdav.url': '  https://dav.jianguoyun.com/dav/  ',
      'sync.webdav.username': ' user@example.com ',
      'sync.webdav.password': '   ',
    },
  }
  const webdavMod = loadModules({
    webdav: {
      createClient(url, opts) {
        calls.push({ url, opts })
        return { getDirectoryContents: async () => [] }
      },
    },
    '@/store/setting/state': { __esModule: true, default: settingState },
    '@/utils/log': { log: { warn: () => {}, info: () => {}, error: () => {} } },
  })('src/utils/webdav.ts')

  await assert.rejects(webdavMod.testConnection(), /密码未填写/)
  settingState.setting['sync.webdav.password'] = ' app-pass-123 \n'
  webdavMod.resetClient()
  assert.equal(await webdavMod.testConnection(), true)
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
    url: 'https://dav.jianguoyun.com/dav/',
    opts: { username: 'user@example.com', password: 'app-pass-123' },
  })
})
