// import { dateFormat } from '@/utils/common'
import { saveListPosition, setListUpdateTime } from '@/utils/data'
import { overwriteListMusics, setFetchingListStatus } from './list'
import { clearSonglistDetailCache, getListDetailAll } from '@/core/songlist'
import { getListDetailAll as getBoardListAll } from '@/core/leaderboard'

export const normalizeSourceListId = (source: LX.OnlineSource, rawSourceListId: string): string => {
  const trimmed = String(rawSourceListId ?? '').trim()
  if (!trimmed || /^board__/.test(trimmed)) return trimmed
  const prefix = `${source}__`
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed
}

const fetchList = async (id: string, source: LX.OnlineSource, sourceListId: string) => {
  setFetchingListStatus(id, true)

  const normalizedId = normalizeSourceListId(source, sourceListId)
  let promise
  if (/^board__/.test(normalizedId)) {
    const boardId = normalizedId.replace(/^board__/, '')
    promise = boardId
      ? getBoardListAll(boardId, true)
      : Promise.reject(new Error('id not defined: ' + sourceListId))
  } else {
    clearSonglistDetailCache(source, normalizedId)
    promise = getListDetailAll(source, normalizedId, true)
  }
  return promise.finally(() => {
    setFetchingListStatus(id, false)
  })
}

export default async (targetListInfo: LX.List.UserListInfo) => {
  // console.log(targetListInfo)
  if (!targetListInfo.source || !targetListInfo.sourceListId) return
  const list = await fetchList(
    targetListInfo.id,
    targetListInfo.source,
    targetListInfo.sourceListId
  )
  // console.log(list)
  await overwriteListMusics(targetListInfo.id, list)
  await saveListPosition(targetListInfo.id, 0)
  const now = Date.now()
  await setListUpdateTime(targetListInfo.id, now)
  // TODO
  // setUpdateTime(targetListInfo.id, dateFormat(now))
}
