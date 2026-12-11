import { useEffect, useState } from 'react'
import { getData, saveData } from '@/plugins/storage'
import {
  existsFile,
  extname,
  mkdir,
  moveFile,
  privateStorageDirectoryPath,
  readDir,
  selectFile,
  unlink,
} from '@/utils/fs'
import { hasNativeGalleryPicker, pickGalleryImage } from '@/utils/nativeModules/utils'

export type ProfileBgPreset = 'moon' | 'night' | 'sunset' | 'rose' | 'blue'

export interface UserProfile {
  nickname: string
  statusText: string
  avatarPath: string
  bgPath: string
  bgPreset: ProfileBgPreset
}

export const PROFILE_STORAGE_KEY = '@flow_user_profile_v1'

export const PROFILE_BG_PRESETS: ReadonlyArray<{
  id: ProfileBgPreset
  label: string
  swatch: [string, string]
}> = [
  { id: 'moon', label: '月夜山峦', swatch: ['#465070', '#181C2E'] },
  { id: 'night', label: '暮夜黑胶', swatch: ['#8273B2', '#343350'] },
  { id: 'sunset', label: '暖霞日落', swatch: ['#E07A5F', '#A8433E'] },
  { id: 'rose', label: '玫瑰流光', swatch: ['#DB7786', '#9B3557'] },
  { id: 'blue', label: '静谧深海', swatch: ['#4A9CA8', '#194F72'] },
]

export const DEFAULT_USER_PROFILE: UserProfile = {
  nickname: '我的音乐主页',
  statusText: '',
  avatarPath: '',
  bgPath: '',
  bgPreset: 'moon',
}

const VALID_PRESETS = new Set<ProfileBgPreset>(['moon', 'night', 'sunset', 'rose', 'blue'])

export const normalizeUserProfile = (raw: unknown): UserProfile => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_USER_PROFILE }
  const obj = raw as Record<string, unknown>
  const nickname =
    typeof obj.nickname === 'string' && obj.nickname.trim()
      ? obj.nickname.trim().slice(0, 24)
      : DEFAULT_USER_PROFILE.nickname
  const statusText = typeof obj.statusText === 'string' ? obj.statusText.trim().slice(0, 32) : ''
  const avatarPath = typeof obj.avatarPath === 'string' ? obj.avatarPath.trim() : ''
  const bgPath = typeof obj.bgPath === 'string' ? obj.bgPath.trim() : ''
  const bgPreset =
    typeof obj.bgPreset === 'string' && VALID_PRESETS.has(obj.bgPreset as ProfileBgPreset)
      ? (obj.bgPreset as ProfileBgPreset)
      : DEFAULT_USER_PROFILE.bgPreset
  return { nickname, statusText, avatarPath, bgPath, bgPreset }
}

export const buildProfileImageFilename = (
  kind: 'avatar' | 'bg',
  originalName: string,
  timestamp = Date.now()
): string => {
  const rawExt = extname(originalName || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(rawExt) ? rawExt : 'jpg'
  return `${kind}_${timestamp}.${safeExt}`
}

let currentProfile: UserProfile = { ...DEFAULT_USER_PROFILE }
let initialized = false
const listeners = new Set<(profile: UserProfile) => void>()

const emit = () => {
  const snapshot = { ...currentProfile }
  listeners.forEach((fn) => fn(snapshot))
}

export const getUserProfile = (): UserProfile => ({ ...currentProfile })

const getProfileDir = () => `${privateStorageDirectoryPath}/flow_profile`

const stripFileScheme = (p: string) => p.replace(/^file:\/\//, '')

const repairBrokenProfilePath = async (
  kind: 'avatar' | 'bg',
  savedPath: string
): Promise<string> => {
  if (!savedPath) return ''
  const raw = stripFileScheme(savedPath)
  if (raw.startsWith('http://') || raw.startsWith('https://')) return savedPath
  try {
    if (await existsFile(raw)) return raw
  } catch {
    // Continue to recovery scan
  }

  // Self-heal from v1.0.0 where FileSystem.mv renamed the file to <kind>_<ts>.ext
  // while storing the old pre-rename path.
  try {
    const profileDir = getProfileDir()
    if (await existsFile(profileDir)) {
      const entries = (await readDir(profileDir)) as Array<{
        name?: string
        path?: string
        isDirectory?: boolean
        lastModified?: number
      }>
      const prefix = `${kind}_`
      const matched = (entries || [])
        .filter((item) => item && !item.isDirectory && typeof item.name === 'string' && item.name.startsWith(prefix))
        .sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0))
      if (matched.length > 0 && matched[0].path) {
        const candidate = stripFileScheme(matched[0].path)
        if (await existsFile(candidate)) return candidate
      }
    }
  } catch {
    // Fall back to empty path so default preset renders cleanly
  }
  return ''
}

export const initUserProfile = async (): Promise<UserProfile> => {
  if (initialized) return getUserProfile()
  try {
    const saved = await getData<Partial<UserProfile>>(PROFILE_STORAGE_KEY)
    const normalized = normalizeUserProfile(saved)
    const [repairedAvatar, repairedBg] = await Promise.all([
      repairBrokenProfilePath('avatar', normalized.avatarPath),
      repairBrokenProfilePath('bg', normalized.bgPath),
    ])
    const changed = repairedAvatar !== normalized.avatarPath || repairedBg !== normalized.bgPath
    currentProfile = {
      ...normalized,
      avatarPath: repairedAvatar,
      bgPath: repairedBg,
    }
    if (changed) {
      await saveData(PROFILE_STORAGE_KEY, currentProfile).catch(() => {})
    }
  } catch {
    currentProfile = { ...DEFAULT_USER_PROFILE }
  }
  initialized = true
  emit()
  return getUserProfile()
}

export const updateUserProfile = async (patch: Partial<UserProfile>): Promise<UserProfile> => {
  const next = normalizeUserProfile({ ...currentProfile, ...patch })
  currentProfile = next
  initialized = true
  emit()
  try {
    await saveData(PROFILE_STORAGE_KEY, next)
  } catch {
    // Keep updated in-memory state even if persistence fails transiently
  }
  return getUserProfile()
}

const safeUnlinkOld = async (oldPath: string, newPath: string) => {
  const cleanOld = stripFileScheme(oldPath)
  const cleanNew = stripFileScheme(newPath)
  if (!cleanOld || cleanOld === cleanNew) return
  try {
    if (cleanOld.includes('/flow_profile/') && (await existsFile(cleanOld))) {
      await unlink(cleanOld)
    }
  } catch {
    // Ignore cleanup failure for previous profile image
  }
}

/**
 * Open the system Gallery directly (via native pickGalleryImage when available) to select a photo,
 * save it into app private storage with a unique filename, update local profile, and clean up the
 * previously replaced image.
 */
export const pickAndSaveProfileImage = async (
  kind: 'avatar' | 'bg'
): Promise<string | null> => {
  let finalPath: string | null = null

  if (hasNativeGalleryPicker()) {
    const maxDim = kind === 'avatar' ? 512 : 1600
    const picked = await pickGalleryImage(kind, maxDim)
    if (!picked) return null
    finalPath = stripFileScheme(picked)
  } else {
    const profileDir = getProfileDir()
    if (!(await existsFile(profileDir))) {
      await mkdir(profileDir)
    }
    const picked = await selectFile({
      mimeTypes: ['image/*'],
      toPath: profileDir,
    })
    if (!picked || !picked.data) return null

    const copiedPath = stripFileScheme(picked.data)
    const targetName = buildProfileImageFilename(kind, picked.name || copiedPath)
    const targetPath = `${profileDir}/${targetName}`

    finalPath = copiedPath
    if (copiedPath !== targetPath) {
      try {
        await moveFile(copiedPath, targetPath)
        // FileSystem.mv resolves to void/undefined on Android; always verify target existence on disk.
        if (await existsFile(targetPath)) {
          finalPath = targetPath
        }
      } catch {
        finalPath = (await existsFile(targetPath)) ? targetPath : copiedPath
      }
    }
  }

  if (!finalPath) return null
  const prevPath = kind === 'avatar' ? currentProfile.avatarPath : currentProfile.bgPath
  await updateUserProfile(kind === 'avatar' ? { avatarPath: finalPath } : { bgPath: finalPath })
  await safeUnlinkOld(prevPath, finalPath)
  return finalPath
}

export const resetProfileImage = async (kind: 'avatar' | 'bg'): Promise<UserProfile> => {
  const prevPath = kind === 'avatar' ? currentProfile.avatarPath : currentProfile.bgPath
  const next = await updateUserProfile(kind === 'avatar' ? { avatarPath: '' } : { bgPath: '' })
  await safeUnlinkOld(prevPath, '')
  return next
}

export const useUserProfile = (): UserProfile => {
  const [profile, setProfile] = useState<UserProfile>(() => getUserProfile())

  useEffect(() => {
    listeners.add(setProfile)
    void initUserProfile()
    return () => {
      listeners.delete(setProfile)
    }
  }, [])

  return profile
}
