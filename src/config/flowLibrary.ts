export const FLOW_LOCAL_LIST_ID = 'flow_local_library'

const isDevicePath = (path: string) => /^(\/|file:\/\/|content:\/\/)/.test(path)

/** Show device files once, even when the same file is in several saved playlists. */
export const collectLocalMusic = (lists: LX.Music.MusicInfo[][], downloads: LX.Download.DownloadTask[] = []) => {
  const tracks = new Map<string, LX.Music.MusicInfoLocal>()
  const add = (music: LX.Music.MusicInfo) => {
    if (music.source !== 'local' || !isDevicePath(music.meta.filePath ?? '')) return
    const key = music.meta.filePath.replace(/^file:\/\//, '')
    if (!tracks.has(key)) tracks.set(key, music)
  }
  for (const list of lists) for (const music of list) add(music)
  for (const task of downloads) {
    if (task.status !== 'completed' || !isDevicePath(task.filePath ?? '')) continue
    const music = task.musicInfo
    add({
      id: task.filePath, source: 'local', name: music.name, singer: music.singer, interval: music.interval,
      meta: { filePath: task.filePath, songId: task.filePath, albumName: music.meta.albumName ?? '', picUrl: music.meta.picUrl, ext: task.fileName.split('.').pop() ?? '' },
    })
  }
  return [...tracks.values()]
}
