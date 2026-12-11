const test = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')

test('normalizeUserProfile sanitizes fields, trims text, and falls back safely', () => {
  const mod = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/plugins/storage': { getData: async () => null, saveData: async () => {} },
    '@/utils/fs': {
      existsFile: async () => false,
      extname: (name) => (name.includes('.') ? name.split('.').pop() : ''),
      mkdir: async () => {},
      moveFile: async () => true,
      privateStorageDirectoryPath: '/data/app',
      selectFile: async () => null,
      unlink: async () => true,
    },
  })('src/core/userProfile.ts')

  const def = mod.normalizeUserProfile(null)
  assert.equal(def.nickname, '我的音乐主页')
  assert.equal(def.bgPreset, 'moon')
  assert.equal(def.avatarPath, '')

  const custom = mod.normalizeUserProfile({
    nickname: '  呃哦呵呵  ',
    statusText: '  单曲循环中  ',
    avatarPath: ' /data/app/flow_profile/avatar_1.png ',
    bgPreset: 'invalid_preset',
  })
  assert.equal(custom.nickname, '呃哦呵呵')
  assert.equal(custom.statusText, '单曲循环中')
  assert.equal(custom.avatarPath, '/data/app/flow_profile/avatar_1.png')
  assert.equal(custom.bgPreset, 'moon')

  assert.equal(mod.buildProfileImageFilename('avatar', 'photo.PNG', 12345), 'avatar_12345.png')
  assert.equal(mod.buildProfileImageFilename('bg', 'wallpaper.heic', 99), 'bg_99.jpg')
})

test('pickAndSaveProfileImage copies chosen gallery photo, persists profile, and cleans up previous file', async () => {
  const store = new Map()
  const fsState = new Set()
  const unlinked = []
  let selectResult = { name: 'me.jpg', data: '/data/app/flow_profile/me.jpg' }

  const mod = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/plugins/storage': {
      getData: async (k) => store.get(k) ?? null,
      saveData: async (k, v) => { store.set(k, v) },
    },
    '@/utils/fs': {
      existsFile: async (p) => fsState.has(p),
      extname: (name) => (name.includes('.') ? name.split('.').pop() : ''),
      mkdir: async (p) => { fsState.add(p) },
      moveFile: async (from, to) => {
        fsState.delete(from)
        fsState.add(to)
        return true
      },
      privateStorageDirectoryPath: '/data/app',
      selectFile: async () => selectResult,
      unlink: async (p) => {
        unlinked.push(p)
        fsState.delete(p)
        return true
      },
    },
  })('src/core/userProfile.ts')

  const firstPath = await mod.pickAndSaveProfileImage('avatar')
  assert.match(firstPath, /^\/data\/app\/flow_profile\/avatar_\d+\.jpg$/)
  assert.equal(mod.getUserProfile().avatarPath, firstPath)
  assert.equal(store.get(mod.PROFILE_STORAGE_KEY).avatarPath, firstPath)

  // Picking a second avatar cleans up the first one
  selectResult = { name: 'new.webp', data: '/data/app/flow_profile/new.webp' }
  const secondPath = await mod.pickAndSaveProfileImage('avatar')
  assert.match(secondPath, /^\/data\/app\/flow_profile\/avatar_\d+\.webp$/)
  assert.equal(mod.getUserProfile().avatarPath, secondPath)
  assert.deepEqual(unlinked, [firstPath])

  // Resetting avatar clears path and removes second file
  await mod.resetProfileImage('avatar')
  assert.equal(mod.getUserProfile().avatarPath, '')
  assert.deepEqual(unlinked, [firstPath, secondPath])
})
