import RNFS from 'react-native-fs'
import { storageDataPrefix as keys } from '@/config/constant'
import { saveDataAtomic } from '@/plugins/storage'
import { getUserLists, getListMusics, getDislikeListRules } from '@/utils/data'
import { allMusicList, setUserLists, setMusicList } from '@/utils/listManage'
import { overwirteDislikeInfo } from '@/utils/dislikeManage'
import { setDislikeInfo } from '@/core/dislikeList'
import { setUserList, setActiveList } from '@/core/list'
import listState from '@/store/list/state'
import { libraryTransaction } from '@/core/libraryLock'
import { normalizeCloudData, preserveLocalTracks } from './data'
import { cloudHash } from './protocol'
import { uuid } from './platform'
import type { CloudData } from './types'

export async function fullLibrary() {
  const userList = await getUserLists()
  return {
    lists: {
      defaultList: await getListMusics('default'), loveList: await getListMusics('love'),
      userList: await Promise.all(userList.map(async list => ({ ...list, list: await getListMusics(list.id) }))),
    },
    dislike: await getDislikeListRules(),
  }
}
export const readLocal = () => libraryTransaction(async () => normalizeCloudData(await fullLibrary(), true))

export const applyLocal = (remote: CloudData, expectedHash: string) => libraryTransaction(async () => {
  const current = await fullLibrary()
  if (cloudHash(normalizeCloudData(current, true)) !== expectedHash) throw new Error('local_changed')
  const lists = preserveLocalTracks(remote, current.lists)
  const info = lists.userList.map(({ list, ...metadata }) => metadata)
  const writes: Array<[string, unknown]> = [
    [keys.userList, info], [keys.list + 'default', lists.defaultList],
    [keys.list + 'love', lists.loveList], [keys.dislikeList, remote.dislike],
    ...lists.userList.map(list => [keys.list + list.id, list.list] as [string, unknown]),
  ]
  // Database commit precedes in-memory publication. Temp queue, downloads and
  // local files never participate in this transaction.
  await saveDataAtomic(writes)
  const changed = new Set([...allMusicList.keys(), 'default', 'love', ...info.map(i => i.id)])
  for (const id of [...allMusicList.keys()]) if (!['default', 'love', 'temp'].includes(id)) allMusicList.delete(id)
  setUserLists(info); setUserList(info)
  setMusicList('default', lists.defaultList); setMusicList('love', lists.loveList)
  for (const list of lists.userList) setMusicList(list.id, list.list)
  setDislikeInfo(await overwirteDislikeInfo(remote.dislike))
  if (!['default', 'love', 'temp', ...info.map(i => i.id)].includes(listState.activeListId)) setActiveList('default')
  global.app_event.myListMusicUpdate([...changed])
  global.dislike_event.dislike_changed()
})

export async function backupLocal() {
  const data = await libraryTransaction(fullLibrary)
  const folder = RNFS.DocumentDirectoryPath + '/cloud-sync-backups'
  await RNFS.mkdir(folder)
  const path = `${folder}/${Date.now()}-${uuid()}.json`
  await RNFS.writeFile(path + '.tmp', JSON.stringify({ protocol: 'lx-flow-local-backup', version: 1, createdAt: Date.now(), ...data }), 'utf8')
  await RNFS.moveFile(path + '.tmp', path)
}
