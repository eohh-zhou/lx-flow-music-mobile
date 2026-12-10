export interface ListeningSample { time: number; position: number; playing: boolean; id: string; rate: number }
export function listeningDelta(previous: ListeningSample | null, current: ListeningSample) {
  if (!previous || previous.id !== current.id || !previous.playing || !current.playing) return 0
  const elapsed = (current.time - previous.time) / 1000
  const delta = current.position - previous.position
  if (elapsed <= 0 || elapsed > 15 || delta <= 0 || delta > elapsed * Math.max(0.1, current.rate) + 2) return 0
  return Math.max(0, Math.min(elapsed, delta / Math.max(0.1, current.rate)))
}
export const listeningHours = (seconds: number) => seconds > 0 && seconds < 360 ? '<0.1' : (Math.max(0, seconds) / 3600).toFixed(1)
