/**
 * Pure list reordering helpers for drag-and-drop song sorting.
 */

export const clampIndex = (index: number, length: number): number => {
  if (length <= 0) return 0
  return Math.max(0, Math.min(length - 1, Math.floor(index)))
}

export const moveItem = <T>(list: readonly T[], fromIndex: number, toIndex: number): T[] => {
  if (!list.length) return []
  const from = clampIndex(fromIndex, list.length)
  const to = clampIndex(toIndex, list.length)
  if (from === to) return [...list]
  const next = [...list]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

export const moveItemToTop = <T>(list: readonly T[], index: number): T[] =>
  moveItem(list, index, 0)

export const hasOrderChanged = <T extends { id: string }>(
  original: readonly T[],
  updated: readonly T[]
): boolean => {
  if (original.length !== updated.length) return true
  for (let i = 0; i < original.length; i++) {
    if (original[i].id !== updated[i].id) return true
  }
  return false
}

export const computeTargetIndex = (
  contentY: number,
  rowHeight: number,
  itemCount: number
): number => {
  if (itemCount <= 0 || rowHeight <= 0) return 0
  return clampIndex(Math.floor(contentY / rowHeight), itemCount)
}
