const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')
const { FLOW_TABS, primaryTab } = loadModules()('src/config/flowUi.ts')
const { collectLocalMusic } = loadModules()('src/config/flowLibrary.ts')

test('three primary tabs retain their order and secondary pages return to their section', () => {
  assert.equal(FLOW_TABS.map(tab => tab.label).join('/'), '发现/乐库/我的')
  assert.equal(FLOW_TABS.some(tab => tab.id === 'nav_search'), false)
  assert.equal(FLOW_TABS.some(tab => tab.id === 'nav_local'), false)
  for (const tab of FLOW_TABS) assert.equal(primaryTab(tab.id), tab.id)
  assert.equal(primaryTab('nav_search'), 'nav_home')
  assert.equal(primaryTab('nav_song_recognizer'), 'nav_home')
  for (const id of ['nav_top', 'nav_songlist', 'nav_daily_rec', 'nav_webdav', 'nav_onedrive']) assert.equal(primaryTab(id), 'nav_online')
  for (const id of ['nav_local', 'nav_setting', 'nav_love', 'nav_play_history', 'nav_listening', 'nav_followed_artists', 'nav_subscribed_albums', 'nav_my_playlist']) assert.equal(primaryTab(id), 'nav_mine')
})

test('Mine uses immersive full-bleed profile backdrop, customizable avatar/bg, and tabbed playlists', () => {
  const mobileRoot = path.resolve(__dirname, '..')
  const headerSrc = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Vertical/Header.tsx'), 'utf8')
  assert.doesNotMatch(headerSrc, /id === 'nav_home'[^\n]*nav_listening/)
  assert.match(headerSrc, /if \(id === 'nav_mine'\)/)
  const mineSrc = fs.readFileSync(path.join(mobileRoot, 'src/screens/Home/Views/FlowHub/Mine.tsx'), 'utf8')
  assert.match(mineSrc, /MineBackdrop/)
  assert.match(mineSrc, /ProfileEditModal/)
  assert.match(mineSrc, /AccountPlaylistSection/)
  assert.match(mineSrc, /nav_listening/)
  assert.match(mineSrc, /useState\(true\)/)
})

test('settings shortcuts and search focus are one-shot entry requests', () => {
  const visited = []
  const nav = loadModules({ './common': { setNavActiveId: id => visited.push(id) } })('src/core/flowNavigation.ts')
  nav.openSettingSection('sync')
  assert.equal(visited.at(-1), 'nav_setting')
  assert.equal(nav.consumeSettingEntry(), 'sync')
  assert.equal(nav.consumeSettingEntry(), null)
  nav.openSettingSection('backup')
  nav.openSettingSection()
  assert.equal(nav.consumeSettingEntry(), null)
  nav.openDiscoverySearch()
  assert.equal(visited.at(-1), 'nav_search')
  assert.equal(nav.consumeSearchFocus(), true)
  assert.equal(nav.consumeSearchFocus(), false)
})

const local = (id, filePath) => ({ id, source: 'local', name: id, singer: '', interval: null, meta: { filePath } })
const online = { id: 'online', source: 'wy', name: '下载歌曲', singer: '歌手', interval: '03:20', meta: { albumName: '专辑', picUrl: '' } }
test('local library deduplicates device paths and excludes online and remote cloud files', () => {
  const first = local('first', '/storage/emulated/0/Music/song.mp3')
  const tracks = collectLocalMusic([[first, online], [local('duplicate', 'file:///storage/emulated/0/Music/song.mp3'), local('cloud', 'https://cloud.example/song.mp3'), local('saf', 'content://media/123')]])
  assert.equal(tracks.length, 2)
  assert.equal(tracks[0], first)
  assert.equal(tracks[1].id, 'saf')
})

test('only completed device downloads join the local playback queue', () => {
  const task = { musicInfo: online, filePath: '/storage/emulated/0/Music/download.flac', fileName: 'download.flac', status: 'completed' }
  const tracks = collectLocalMusic([], [task, { ...task, filePath: '/pending.mp3', status: 'downloading' }, { ...task, filePath: 'https://example.test/song.mp3' }])
  assert.equal(tracks.length, 1)
  assert.equal(tracks[0].source, 'local')
  assert.equal(tracks[0].name, online.name)
  assert.equal(tracks[0].meta.filePath, task.filePath)
  assert.equal(tracks[0].meta.ext, 'flac')
  assert.equal(collectLocalMusic([[local('saved', task.filePath)]], [task]).length, 1)
})

test('folder import recognizes audio extensions when the provider omits MIME types', async () => {
  const files = [{ name: 'one.MP3' }, { name: 'two.FLAC' }, { name: 'three.wav' }, { name: 'audio.bin', mimeType: 'audio/aac' }, { name: 'folder.mp3', isDirectory: true }, { name: 'cover.jpg', mimeType: 'image/jpeg' }]
  const media = loadModules({ '@/utils/fs': { readDir: async () => files, extname: name => name.split('.').pop(), privateStorageDirectoryPath: '/test' }, 'react-native-local-media-metadata': {} })('src/utils/localMediaMetadata.ts')
  const found = await media.scanAudioFiles('/test/music')
  assert.equal(found.map(file => file.name).join(','), 'one.MP3,two.FLAC,three.wav,audio.bin')
})

test('SAF imports check document access while downloaded files use ordinary filesystem paths', async () => {
  const calls = []
  const fs = loadModules({ 'react-native-fs': { exists: async path => { calls.push(['disk', path]); return true } }, 'react-native-file-system': { Dirs: { CacheDir: '/cache', DocumentDir: '/files', SDCardDir: '/storage' }, FileSystem: { exists: async path => { calls.push(['document', path]); return true } } } })('src/utils/fs.ts')
  const uri = 'content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2Ftrack.wav'
  assert.equal(await fs.existsFile(uri), true)
  assert.equal(await fs.existsFile('/storage/Music/track.mp3'), true)
  assert.equal(await fs.existsFile('file:///storage/Music/track.mp3'), true)
  assert.deepEqual(calls, [['document', uri], ['disk', '/storage/Music/track.mp3'], ['disk', '/storage/Music/track.mp3']])
})
