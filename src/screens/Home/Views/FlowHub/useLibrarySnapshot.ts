import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMyList } from '@/store/list/hook'
import { useDownloadTasks } from '@/store/download/hook'
import { getListMusics } from '@/core/list'
import { collectLocalMusic } from '@/config/flowLibrary'
import { pickFirstTrackCover } from '@/utils/accountPlaylists'

export default () => {
  const lists = useMyList()
  const downloads = useDownloadTasks()
  const request = useRef(0)
  const [musicLists, setMusicLists] = useState<LX.Music.MusicInfo[][]>([])
  const [songsByListId, setSongsByListId] = useState<Record<string, LX.Music.MusicInfo[]>>({})
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [covers, setCovers] = useState<Record<string, string>>({})
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const data = await Promise.all(lists.map(list => getListMusics(list.id)))
      if (id !== request.current) return
      setMusicLists(data)
      setSongsByListId(Object.fromEntries(lists.map((list, index) => [list.id, data[index]])))
      setCounts(Object.fromEntries(lists.map((list, index) => [list.id, data[index].length])))
      setCovers(
        Object.fromEntries(
          lists.map((list, index) => [
            list.id,
            pickFirstTrackCover(data[index] as unknown as Array<Record<string, any>>),
          ])
        )
      )
      setError(false)
    } catch {
      if (id === request.current) setError(true)
    } finally {
      if (id === request.current) setLoading(false)
    }
  }, [lists])
  useEffect(() => {
    const update = () => { void refresh() }
    update()
    global.app_event.on('myListMusicUpdate', update)
    return () => { ++request.current; global.app_event.off('myListMusicUpdate', update) }
  }, [refresh])
  const localTracks = useMemo(() => collectLocalMusic(musicLists, downloads), [musicLists, downloads])
  return { lists, songsByListId, counts, covers, localTracks, downloads, error, loading, refresh }
}
