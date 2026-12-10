import { AppState } from 'react-native'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { getPosition } from '@/plugins/player'
import { getData, saveDataAtomic } from '@/plugins/storage'
import { listeningDelta, type ListeningSample } from './listeningMetrics'

interface Day { seconds: number; tracks: Record<string, { name: string; singer: string; seconds: number }> }
export type ListeningLedger = Record<string, Day>
const KEY = '@flow_listening_stats_v1'
let ledger: ListeningLedger = {}
let ready: Promise<void> | undefined
let previous: ListeningSample | null = null
let generation = 0
let saved = 0
let saving = false
const listeners = new Set<() => void>()
export const onListeningStats = (callback: () => void) => { listeners.add(callback); return () => { listeners.delete(callback) } }
export const getListeningStats = () => ledger
async function flush() {
  if (saving || saved === generation) return
  saving = true
  const version = generation
  try { await saveDataAtomic([[KEY, ledger]]); saved = version }
  catch { /* Keep unsaved samples in memory and retry on the next flush. */ }
  finally { saving = false }
}
export function initListeningStats() {
  return ready ??= (async () => {
    ledger = await getData<ListeningLedger>(KEY) || {}
    const sample = (position: number) => {
      const current = { time: Date.now(), position, playing: playerState.isPlay, id: String(playerState.musicInfo.id || ''), rate: playerState.playRate || 1 }
      const seconds = listeningDelta(previous, current)
      previous = current
      if (!seconds || !current.id) return
      const date = new Date(current.time)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const day = ledger[key] ??= { seconds: 0, tracks: {} }
      const track = day.tracks['track:' + current.id] ??= { name: playerState.musicInfo.name, singer: playerState.musicInfo.singer, seconds: 0 }
      track.seconds += seconds; day.seconds += seconds; generation++
      for (const key of Object.keys(ledger).sort().slice(0, -366)) delete ledger[key]
      for (const listener of listeners) listener()
    }
    global.state_event.on('playProgressChanged', progress => sample(progress.nowPlayTime))
    // The upstream progress timer stops when the display turns off. Query the
    // player independently so background listening remains measurable.
    let polling = false
    BackgroundTimer.setInterval(() => {
      if (!playerState.isPlay || polling) return
      polling = true
      const id = playerState.musicInfo.id
      void getPosition().then(position => {
        if (id === playerState.musicInfo.id && playerState.isPlay) sample(position)
      }).catch(() => {}).finally(() => { polling = false })
    }, 5000)
    for (const event of ['pause', 'stop', 'error', 'setProgress'] as const) {
      global.app_event.on(event, () => { previous = null; void flush() })
    }
    global.app_event.on('musicToggled', () => { previous = null; void flush() })
    AppState.addEventListener('change', state => { if (state !== 'active') void flush() })
    setInterval(() => { void flush() }, 30000)
  })()
}
