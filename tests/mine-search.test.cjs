const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

test('searchMyPlaylistsAndSongs matches local playlists, online playlists, and songs across multiple tokens', () => {
  const { searchMyPlaylistsAndSongs } = loadModules()('src/screens/Home/Views/FlowHub/mineSearchUtils.ts')

  const localLists = [
    { id: 'own_1', name: '深夜单曲循环' },
    { id: 'love', name: '我的收藏' },
  ]
  const songsByListId = {
    own_1: [
      { id: 's1', name: '富士山下', singer: '陈奕迅', meta: { albumName: "What's Going On...?" } },
      { id: 's2', name: '江南', singer: '林俊杰', meta: { albumName: '第二天堂' } },
    ],
    love: [
      { id: 's3', name: '我还想她', singer: '林俊杰', meta: { albumName: 'JJ陆' } },
    ],
  }
  const covers = { own_1: 'https://img/1.jpg', love: 'https://img/2.jpg' }
  const onlinePlaylists = [
    { id: 'tx_1', name: '深夜开车歌单', author: 'QQ', source: 'tx', trackCount: 42 },
    { id: 'wy_1', name: '年度华语精选', author: '网易云', source: 'wy', trackCount: 18 },
  ]

  // Empty query returns empty arrays
  const empty = searchMyPlaylistsAndSongs({ query: '   ', localLists, songsByListId, covers, onlinePlaylists })
  assert.equal(empty.localPlaylists.length, 0)
  assert.equal(empty.onlinePlaylists.length, 0)
  assert.equal(empty.songs.length, 0)

  // Playlist name matching across local + online
  const byPlaylist = searchMyPlaylistsAndSongs({ query: '深夜', localLists, songsByListId, covers, onlinePlaylists })
  assert.equal(byPlaylist.localPlaylists.length, 1)
  assert.equal(byPlaylist.localPlaylists[0].id, 'own_1')
  assert.equal(byPlaylist.onlinePlaylists.length, 1)
  assert.equal(byPlaylist.onlinePlaylists[0].id, 'tx_1')

  // Multi-token song matching by singer + song title
  const multiToken = searchMyPlaylistsAndSongs({ query: '林俊杰 想她', localLists, songsByListId, covers, onlinePlaylists })
  assert.equal(multiToken.songs.length, 1)
  assert.equal(multiToken.songs[0].listId, 'love')
  assert.equal(multiToken.songs[0].song.name, '我还想她')
  assert.equal(multiToken.songs[0].index, 0)

  // Case-insensitive album name match
  const byAlbum = searchMyPlaylistsAndSongs({ query: 'jj陆', localLists, songsByListId, covers, onlinePlaylists })
  assert.equal(byAlbum.songs.length, 1)
  assert.equal(byAlbum.songs[0].song.id, 's3')
})

test('Mine removes nickname badge pill and opens in-playlist search modal from top search button', () => {
  const mineSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/screens/Home/Views/FlowHub/Mine.tsx'),
    'utf8'
  )
  assert.doesNotMatch(mineSrc, /badgePill/)
  assert.match(mineSrc, /MinePlaylistSearchModal/)
  assert.match(mineSrc, /setSearchVisible\(true\)/)
})
