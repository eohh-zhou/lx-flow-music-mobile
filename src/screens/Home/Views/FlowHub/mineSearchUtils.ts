export interface LocalPlaylistSummary {
  id: string
  name: string
}

export interface SearchableSong {
  id: string
  name: string
  singer: string
  meta?: {
    albumName?: string | null
    picUrl?: string | null
  }
}

export interface OnlinePlaylistSummary {
  id: string
  name: string
  author?: string
  img?: string
  source: 'tx' | 'wy'
  trackCount?: number
  playCount?: number | string
  desc?: string
  userId?: string | number
}

export interface MatchedLocalPlaylist {
  id: string
  name: string
  count: number
  cover: string
}

export interface MatchedSongItem {
  key: string
  listId: string
  listName: string
  index: number
  song: SearchableSong
}

export interface MineSearchResult {
  localPlaylists: MatchedLocalPlaylist[]
  onlinePlaylists: OnlinePlaylistSummary[]
  songs: MatchedSongItem[]
}

const normalize = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : ''

const matchesAllTokens = (haystack: string, tokens: string[]): boolean => {
  if (!tokens.length) return false
  for (const token of tokens) {
    if (!haystack.includes(token)) return false
  }
  return true
}

export const searchMyPlaylistsAndSongs = ({
  query,
  localLists,
  songsByListId,
  covers,
  onlinePlaylists = [],
  songLimit = 80,
}: {
  query: string
  localLists: LocalPlaylistSummary[]
  songsByListId: Record<string, SearchableSong[]>
  covers: Record<string, string>
  onlinePlaylists?: OnlinePlaylistSummary[]
  songLimit?: number
}): MineSearchResult => {
  const tokens = normalize(query)
    .split(/\s+/)
    .filter(Boolean)

  if (!tokens.length) {
    return { localPlaylists: [], onlinePlaylists: [], songs: [] }
  }

  const matchedLocalPlaylists: MatchedLocalPlaylist[] = []
  const matchedSongs: MatchedSongItem[] = []

  for (const list of localLists) {
    const songs = songsByListId[list.id] ?? []
    if (matchesAllTokens(normalize(list.name), tokens)) {
      matchedLocalPlaylists.push({
        id: list.id,
        name: list.name,
        count: songs.length,
        cover: covers[list.id] || '',
      })
    }

    if (matchedSongs.length < songLimit) {
      for (let idx = 0; idx < songs.length; idx++) {
        const song = songs[idx]
        const combined = `${normalize(song.name)} ${normalize(song.singer)} ${normalize(song.meta?.albumName)}`
        if (matchesAllTokens(combined, tokens)) {
          matchedSongs.push({
            key: `${list.id}:${song.id}:${idx}`,
            listId: list.id,
            listName: list.name,
            index: idx,
            song,
          })
          if (matchedSongs.length >= songLimit) break
        }
      }
    }
  }

  const matchedOnlinePlaylists = onlinePlaylists.filter((pl) =>
    matchesAllTokens(`${normalize(pl.name)} ${normalize(pl.author)}`, tokens)
  )

  return {
    localPlaylists: matchedLocalPlaylists,
    onlinePlaylists: matchedOnlinePlaylists,
    songs: matchedSongs,
  }
}
