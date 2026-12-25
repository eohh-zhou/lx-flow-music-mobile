import { createList, setTempList, updateUserList } from '@/core/list'
import { playList } from '@/core/player/player'
import { clearSonglistDetailCache, getListDetail, getListDetailAll } from '@/core/songlist'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import syncSourceList from '@/core/syncSourceList'
import { confirmDialog, toMD5, toast } from '@/utils/tools'
import { type Source } from '@/store/songlist/state'

const getListId = (id: string, source: LX.OnlineSource) => `${source}__${id}`

export const findExistingCollectedList = (
  userLists: LX.List.UserListInfo[],
  id: string,
  source: LX.OnlineSource,
  name: string,
  expectedId: string
): LX.List.UserListInfo | undefined => {
  const prefixedId = getListId(id, source)
  const rawId = String(id).trim()
  const trimmedName = String(name ?? '').trim()

  return (
    userLists.find((l) => l.id === expectedId) ??
    userLists.find(
      (l) =>
        l.source === source &&
        (String(l.sourceListId ?? '').trim() === rawId ||
          String(l.sourceListId ?? '').trim() === prefixedId)
    ) ??
    userLists.find((l) => String(l.sourceListId ?? '').trim() === prefixedId) ??
    (trimmedName
      ? userLists.find(
          (l) => String(l.name ?? '').trim() === trimmedName && (!l.source || l.source === source)
        )
      : undefined)
  )
}

export const handlePlay = async (
  id: string,
  source: Source,
  list?: LX.Music.MusicInfoOnline[],
  index = 0
) => {
  const listId = getListId(id, source)
  let isPlayingList = false
  // console.log(list)
  if (!list?.length) list = (await getListDetail(id, source, 1)).list
  if (list?.length) {
    await setTempList(listId, [...list])
    void playList(LIST_IDS.TEMP, index)
    isPlayingList = true
  }
  const fullList = await getListDetailAll(source, id)
  if (!fullList.length) return
  if (isPlayingList) {
    if (listState.tempListMeta.id == listId) {
      await setTempList(listId, [...fullList])
    }
  } else {
    await setTempList(listId, [...fullList])
    void playList(LIST_IDS.TEMP, index)
  }
}

export const handleCollect = async (id: string, source: Source, name: string) => {
  const listId = getListId(id, source)
  const expectedId = `${source}_${toMD5(listId)}`

  const targetList = findExistingCollectedList(listState.userList, id, source, name, expectedId)
  if (targetList) {
    const confirm = await confirmDialog({
      message: global.i18n.t('duplicate_list_tip', { name: targetList.name }),
      cancelButtonText: global.i18n.t('list_import_part_button_cancel'),
      confirmButtonText: global.i18n.t('confirm_button_text'),
    })
    if (!confirm) return

    const updatedInfo: LX.List.UserListInfo = {
      ...targetList,
      source,
      sourceListId: String(id),
    }
    if (targetList.source !== source || String(targetList.sourceListId ?? '') !== String(id)) {
      await updateUserList([updatedInfo])
    }

    try {
      await syncSourceList(updatedInfo)
      toast(global.i18n.t('list_update_success', { name: updatedInfo.name }))
    } catch {
      toast(global.i18n.t('list_update_error', { name: updatedInfo.name }))
    }
    return
  }

  try {
    clearSonglistDetailCache(source, String(id))
    const list = await getListDetailAll(source, id, true)
    await createList({
      name,
      id: expectedId,
      list,
      source,
      sourceListId: String(id),
    })
    toast(global.i18n.t('collect_success'))
  } catch {
    toast(global.i18n.t('list_update_error', { name }))
  }
}
