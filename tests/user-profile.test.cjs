const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadModules } = require('./helpers.cjs')

test('normalizeUserProfile sanitizes fields, trims text, and falls back safely', () => {
  const mod = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/plugins/storage': { getData: async () => null, saveData: async () => {} },
    '@/utils/nativeModules/utils': { hasNativeGalleryPicker: () => false, pickGalleryImage: async () => null },
    '@/utils/fs': {
      existsFile: async () => false,
      extname: (name) => (name.includes('.') ? name.split('.').pop() : ''),
      mkdir: async () => {},
      moveFile: async () => undefined,
      privateStorageDirectoryPath: '/data/app',
      readDir: async () => [],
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

test('pickAndSaveProfileImage prefers native gallery picker, handles void moveFile fallback, and cleans up old images', async () => {
  const store = new Map()
  const fsState = new Set()
  const unlinked = []
  let useNative = true
  let nativeCalls = []
  let selectResult = { name: 'me.jpg', data: '/data/app/flow_profile/me.jpg' }

  const mod = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/plugins/storage': {
      getData: async (k) => store.get(k) ?? null,
      saveData: async (k, v) => { store.set(k, v) },
    },
    '@/utils/nativeModules/utils': {
      hasNativeGalleryPicker: () => useNative,
      pickGalleryImage: async (kind, maxDim) => {
        nativeCalls.push({ kind, maxDim })
        const out = `/data/app/flow_profile/${kind}_native_${nativeCalls.length}.jpg`
        fsState.add(out)
        return out
      },
    },
    '@/utils/fs': {
      existsFile: async (p) => fsState.has(p),
      extname: (name) => (name.includes('.') ? name.split('.').pop() : ''),
      mkdir: async (p) => { fsState.add(p) },
      // Simulate real Android FileSystem.mv returning void/undefined while moving file on disk
      moveFile: async (from, to) => {
        fsState.delete(from)
        fsState.add(to)
        return undefined
      },
      privateStorageDirectoryPath: '/data/app',
      readDir: async () => [],
      selectFile: async () => selectResult,
      unlink: async (p) => {
        unlinked.push(p)
        fsState.delete(p)
        return true
      },
    },
  })('src/core/userProfile.ts')

  // 1. Native system gallery picker path
  const firstPath = await mod.pickAndSaveProfileImage('avatar')
  assert.equal(firstPath, '/data/app/flow_profile/avatar_native_1.jpg')
  assert.deepEqual(nativeCalls[0], { kind: 'avatar', maxDim: 512 })
  assert.equal(mod.getUserProfile().avatarPath, firstPath)
  assert.equal(store.get(mod.PROFILE_STORAGE_KEY).avatarPath, firstPath)

  // 2. Fallback selectFile path where FileSystem.mv returns undefined must STILL save renamed targetPath
  useNative = false
  selectResult = { name: 'new.webp', data: '/data/app/flow_profile/new.webp' }
  const secondPath = await mod.pickAndSaveProfileImage('avatar')
  assert.match(secondPath, /^\/data\/app\/flow_profile\/avatar_\d+\.webp$/)
  assert.equal(mod.getUserProfile().avatarPath, secondPath)
  assert.deepEqual(unlinked, [firstPath])

  // 3. Resetting avatar clears path and removes second file
  await mod.resetProfileImage('avatar')
  assert.equal(mod.getUserProfile().avatarPath, '')
  assert.deepEqual(unlinked, [firstPath, secondPath])
})

test('initUserProfile self-heals broken v1.0.0 profile paths by recovering renamed file or clearing dead path', async () => {
  const store = new Map()
  store.set('@flow_user_profile_v1', {
    nickname: '测试用户',
    statusText: '',
    avatarPath: '/data/app/flow_profile/deleted_old_name.jpg',
    bgPath: '/data/app/flow_profile/gone_bg.jpg',
    bgPreset: 'moon',
  })

  const recoveredAvatar = '/data/app/flow_profile/avatar_1796980000000.jpg'
  const fsState = new Set(['/data/app/flow_profile', recoveredAvatar])

  const mod = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/plugins/storage': {
      getData: async (k) => store.get(k) ?? null,
      saveData: async (k, v) => { store.set(k, v) },
    },
    '@/utils/nativeModules/utils': { hasNativeGalleryPicker: () => true, pickGalleryImage: async () => null },
    '@/utils/fs': {
      existsFile: async (p) => fsState.has(p),
      extname: (name) => (name.includes('.') ? name.split('.').pop() : ''),
      mkdir: async () => {},
      moveFile: async () => undefined,
      privateStorageDirectoryPath: '/data/app',
      readDir: async () => [
        { name: 'avatar_1796980000000.jpg', path: recoveredAvatar, isDirectory: false, lastModified: 200 },
      ],
      selectFile: async () => null,
      unlink: async () => true,
    },
  })('src/core/userProfile.ts')

  const profile = await mod.initUserProfile()
  assert.equal(profile.avatarPath, recoveredAvatar)
  assert.equal(profile.bgPath, '')
  assert.equal(store.get('@flow_user_profile_v1').avatarPath, recoveredAvatar)
  assert.equal(store.get('@flow_user_profile_v1').bgPath, '')
})

test('Native gallery picker, local image rendering, backdrop fallback, and docked bottom bar contracts hold', () => {
  const root = path.resolve(__dirname, '..')
  const utilsJava = fs.readFileSync(
    path.join(root, 'android/app/src/main/java/com/lxnetease/music/mobile/utils/UtilsModule.java'),
    'utf8'
  )
  assert.match(utilsJava, /public void pickGalleryImage\(/)
  assert.match(utilsJava, /Intent\.ACTION_PICK/)
  assert.match(utilsJava, /ExifInterface/)

  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8')
  assert.match(manifest, /<queries>[\s\S]*ACTION_PICK|android\.intent\.action\.PICK/)

  const imageTsx = fs.readFileSync(path.join(root, 'src/components/common/Image.tsx'), 'utf8')
  assert.match(imageTsx, /isLocalImageUri/)
  assert.match(imageTsx, /<_Image/)

  const backdropTsx = fs.readFileSync(path.join(root, 'src/screens/Home/Views/FlowHub/MineBackdrop.tsx'), 'utf8')
  assert.match(backdropTsx, /onError=\{\(\) => setFailed\(true\)\}/)
  assert.doesNotMatch(backdropTsx, /components\/common\/Image/)

  const bottomNavTsx = fs.readFileSync(path.join(root, 'src/screens/Home/Vertical/BottomNav.tsx'), 'utf8')
  assert.match(bottomNavTsx, /width:\s*'100%'/)
  assert.doesNotMatch(bottomNavTsx, /marginHorizontal:\s*22/)

  const statusTsx = fs.readFileSync(
    path.join(root, 'src/components/player/PlayerBar/components/Status.tsx'),
    'utf8'
  )
  assert.match(statusTsx, /musicInfo\.singer/)
})
