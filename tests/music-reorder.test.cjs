const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')
const reorderUtils = loadModules()('src/screens/Home/Views/Mylist/MusicList/reorderUtils.ts')

test('moveItem and moveItemToTop reorder songs safely without mutating the source array', () => {
  const original = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

  const movedDown = reorderUtils.moveItem(original, 0, 2)
  assert.deepEqual(
    Array.from(movedDown, (x) => x.id),
    ['b', 'c', 'a', 'd']
  )
  // Original array must stay untouched
  assert.deepEqual(
    Array.from(original, (x) => x.id),
    ['a', 'b', 'c', 'd']
  )

  const movedUp = reorderUtils.moveItem(original, 3, 1)
  assert.deepEqual(
    Array.from(movedUp, (x) => x.id),
    ['a', 'd', 'b', 'c']
  )

  // Out-of-bounds indices clamp cleanly
  assert.deepEqual(
    Array.from(reorderUtils.moveItem(original, 2, -5), (x) => x.id),
    ['c', 'a', 'b', 'd']
  )
  assert.deepEqual(
    Array.from(reorderUtils.moveItem(original, 0, 99), (x) => x.id),
    ['b', 'c', 'd', 'a']
  )

  // Pin to top
  assert.deepEqual(
    Array.from(reorderUtils.moveItemToTop(original, 2), (x) => x.id),
    ['c', 'a', 'b', 'd']
  )
})

test('hasOrderChanged and computeTargetIndex accurately detect reorder changes and drop slots', () => {
  const a = [{ id: '1' }, { id: '2' }, { id: '3' }]
  const same = [{ id: '1' }, { id: '2' }, { id: '3' }]
  const swapped = [{ id: '2' }, { id: '1' }, { id: '3' }]

  assert.equal(reorderUtils.hasOrderChanged(a, same), false)
  assert.equal(reorderUtils.hasOrderChanged(a, swapped), true)

  assert.equal(reorderUtils.computeTargetIndex(-10, 66, 5), 0)
  assert.equal(reorderUtils.computeTargetIndex(0, 66, 5), 0)
  assert.equal(reorderUtils.computeTargetIndex(65, 66, 5), 0)
  assert.equal(reorderUtils.computeTargetIndex(66, 66, 5), 1)
  assert.equal(reorderUtils.computeTargetIndex(999, 66, 5), 4)
})

test('Mylist MusicList replaces numeric position modal with drag-and-drop MusicReorderView', () => {
  const indexSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/index.tsx'),
    'utf8'
  )
  assert.match(indexSrc, /MusicReorderView/)
  assert.match(indexSrc, /onChangePosition=\{\(info\) => handleOpenReorder\(info\.listId, info\.musicInfo\.id\)\}/)
  assert.doesNotMatch(indexSrc, /MusicPositionModal/)

  const activeListSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/ActiveList.tsx'),
    'utf8'
  )
  assert.match(activeListSrc, /onStartReorder/)

  const reorderSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Mylist/MusicList/MusicReorderView.tsx'),
    'utf8'
  )
  assert.match(reorderSrc, /PanResponder/)
  assert.match(reorderSrc, /overwriteListMusics/)
  assert.match(reorderSrc, /moveItemToTop/)
  assert.doesNotMatch(reorderSrc, /Vibration\.vibrate/)
})
