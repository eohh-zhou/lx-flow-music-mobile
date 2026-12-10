import { AppState, NativeModules } from 'react-native'
import { getData, saveDataAtomic } from '@/plugins/storage'
import settingState from '@/store/setting/state'
import { CloudEngine, type CloudJournal } from './engine'
import { drive, connectDrive, setDriveAccount } from './drive'
import { readLocal, applyLocal, backupLocal } from './local'
import { byteLength, uuid } from './platform'
import type { CloudStatus } from './types'

const KEY = '@lx_flow_drive_v1'
interface Config { id: string; deviceName: string; accountId: string; email: string; auto: boolean; journal: CloudJournal }
let config: Config
let engine: CloudEngine
let initialized: Promise<void> | null = null
let busy = false
let error = ''
let phase: CloudStatus['phase'] = 'idle'
const listeners = new Set<() => void>()
const emit = () => { for (const listener of listeners) listener() }
export const subscribeCloud = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const persist = async (next: Config) => { await saveDataAtomic([[KEY, next]]); config = next }
const guard = () => {
  if (!config?.accountId) throw new Error('auth_required')
  if (settingState.setting['sync.enable'] || (settingState.setting['sync.webdav.enable'] && settingState.setting['sync.webdav.syncLists'])) throw new Error('other_sync_enabled')
}
export const cloudStatus = (): CloudStatus => ({
  configured: true, connected: !!config?.accountId, account: config?.email || '', projectId: '',
  deviceName: config?.deviceName || 'Android', auto: config?.auto || false, busy,
  phase: engine?.conflict ? 'conflict' : phase, error, lastSync: config?.journal.lastSync || 0,
  conflict: engine?.conflict || null, history: engine?.history || [],
})
function createEngine() {
  engine = new CloudEngine({ transport: drive, journal: config.journal,
    persist: async journal => { await persist({ ...config, journal }) },
    local: readLocal, apply: applyLocal, backup: backupLocal, guard,
    device: () => ({ id: config.id, name: config.deviceName }),
  })
}
export function initCloud() {
  return initialized ??= (async () => {
    const saved = await getData<Config>(KEY)
    config = saved || { id: uuid(), deviceName: 'Android', accountId: '', email: '', auto: false, journal: { base: null, pending: null, lastSync: 0 } }
    await persist(config)
    setDriveAccount(config.accountId)
    createEngine()
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { if (config.auto && !engine.conflict && AppState.currentState === 'active') void cloudAction('sync').catch(() => {}) }, 10000)
    }
    global.app_event.on('myListMusicUpdate', schedule)
    global.state_event.on('mylistUpdated', schedule)
    global.dislike_event.on('dislike_changed', schedule)
    AppState.addEventListener('change', state => { if (state === 'active') schedule() })
    setInterval(schedule, 5 * 60 * 1000)
    schedule(); emit()
  })()
}

export async function cloudAction(action: 'connect' | 'disconnect' | 'sync' | 'history' | 'resolve' | 'restore' | 'configure', value?: any) {
  await initCloud()
  if (busy) throw new Error('busy')
  busy = true; error = ''; phase = action === 'connect' ? 'authorizing' : 'syncing'; emit()
  try {
    switch (action) {
      case 'connect': {
        const account = await connectDrive()
        const same = config.accountId === account.id
        await persist({ ...config, email: account.email, accountId: account.id, auto: same && config.auto, journal: same ? config.journal : { base: null, pending: null, lastSync: 0 } })
        setDriveAccount(account.id); createEngine(); break
      }
      case 'disconnect':
        await persist({ ...config, email: '', accountId: '', auto: false, journal: { base: null, pending: null, lastSync: 0 } })
        setDriveAccount(''); createEngine(); break
      case 'sync': await engine.sync(); break
      case 'history': guard(); await engine.loadHistory(); break
      case 'resolve': await engine.resolve(value.token, value.choice); break
      case 'restore': await engine.restore(value); break
      case 'configure': {
        const deviceName = String(value.deviceName).trim()
        if (!deviceName || byteLength(deviceName) > 60) throw new Error('invalid_name')
        if (value.auto) guard()
        await persist({ ...config, deviceName, auto: !!value.auto }); break
      }
    }
    phase = action === 'sync' || action === 'resolve' || action === 'restore' ? 'synced' : 'idle'
  } catch (cause: any) {
    error = String(cause?.code || cause?.message || 'network_error')
    phase = 'error'
    throw cause
  } finally { busy = false; emit() }
}
export const cancelCloudConnect = () => NativeModules.FlowDrive.cancel()
