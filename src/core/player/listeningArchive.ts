import type { ListeningLedger } from './listeningStats'

export type ArchivePeriod = 'week' | 'month' | 'year'

export interface ArchiveTrackStat {
  id: string
  name: string
  singer: string
  seconds: number
  share: number
}

export interface ArchiveArtistStat {
  name: string
  seconds: number
  trackCount: number
  share: number
}

export interface ArchiveBarPoint {
  key: string
  label: string
  seconds: number
}

export interface ListeningArchiveSummary {
  period: ArchivePeriod
  periodLabel: string
  dateRangeLabel: string
  totalSeconds: number
  hoursText: string
  minutesText: string
  activeDays: number
  totalDays: number
  longestStreak: number
  currentStreak: number
  uniqueTracks: number
  uniqueArtists: number
  busiestDay: { date: string; seconds: number } | null
  topTracks: ArchiveTrackStat[]
  topArtists: ArchiveArtistStat[]
  series: ArchiveBarPoint[]
}

const pad2 = (n: number) => String(n).padStart(2, '0')

export const toDayKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

const parseDayKey = (key: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

const splitArtists = (raw: string): string[] => {
  const text = String(raw ?? '').trim()
  if (!text) return []
  return text
    .split(/\s*(?:、|\/|&|,|，|;|\||feat\.|ft\.)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.toLowerCase() !== 'unknown' && s !== '未知歌手')
}

export const formatDurationBrief = (totalSeconds: number): string => {
  const sec = Math.max(0, Math.round(totalSeconds))
  if (sec < 60) return `${sec} 秒`
  const mins = Math.round(sec / 60)
  if (mins < 60) return `${mins} 分钟`
  const hours = sec / 3600
  return hours >= 10 ? `${hours.toFixed(1)} 小时` : `${hours.toFixed(1)} 小时`
}

export function buildListeningArchive(
  ledger: ListeningLedger,
  period: ArchivePeriod,
  now: Date = new Date()
): ListeningArchiveSummary {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayKey = toDayKey(today)

  let startDate: Date
  let periodLabel: string
  if (period === 'week') {
    startDate = new Date(today)
    startDate.setDate(today.getDate() - 6)
    periodLabel = '近 7 天'
  } else if (period === 'month') {
    startDate = new Date(today.getFullYear(), today.getMonth(), 1)
    periodLabel = `${today.getMonth() + 1} 月听歌报告`
  } else {
    startDate = new Date(today.getFullYear(), 0, 1)
    periodLabel = `${today.getFullYear()} 年度档案`
  }

  const startKey = toDayKey(startDate)
  const dateRangeLabel = `${startKey.replace(/-/g, '.')} – ${todayKey.replace(/-/g, '.')}`
  const totalDays = Math.max(1, Math.round((today.getTime() - startDate.getTime()) / 86400000) + 1)

  let totalSeconds = 0
  let activeDays = 0
  let busiestDay: { date: string; seconds: number } | null = null

  const daySecondsMap = new Map<string, number>()
  const trackMap = new Map<string, { id: string; name: string; singer: string; seconds: number }>()
  const artistMap = new Map<string, { name: string; seconds: number; trackIds: Set<string> }>()

  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (!day || dateKey < startKey || dateKey > todayKey) continue
    const sec = Number(day.seconds) || 0
    if (sec <= 0) continue
    totalSeconds += sec
    activeDays += 1
    daySecondsMap.set(dateKey, sec)
    if (!busiestDay || sec > busiestDay.seconds) {
      busiestDay = { date: dateKey, seconds: sec }
    }

    for (const [rawId, info] of Object.entries(day.tracks || {})) {
      const tSec = Number(info?.seconds) || 0
      if (tSec <= 0) continue
      const id = rawId.replace(/^track:/, '')
      const name = String(info?.name || '').trim() || '未知歌曲'
      const singer = String(info?.singer || '').trim() || '未知歌手'
      const prev = trackMap.get(id)
      if (prev) {
        prev.seconds += tSec
      } else {
        trackMap.set(id, { id, name, singer, seconds: tSec })
      }
      const artists = splitArtists(singer)
      const weight = artists.length ? tSec / artists.length : 0
      for (const artist of artists) {
        const key = artist.toLowerCase()
        const entry = artistMap.get(key)
        if (entry) {
          entry.seconds += weight
          entry.trackIds.add(id)
        } else {
          artistMap.set(key, { name: artist, seconds: weight, trackIds: new Set([id]) })
        }
      }
    }
  }

  // 计算连续听歌天数（区间内最长连续 + 截止今天连续）
  let longestStreak = 0
  let running = 0
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate)
    d.setDate(startDate.getDate() + i)
    const k = toDayKey(d)
    if ((daySecondsMap.get(k) || 0) > 0) {
      running += 1
      if (running > longestStreak) longestStreak = running
    } else {
      running = 0
    }
  }

  let currentStreak = 0
  const cursor = new Date(today)
  // 如果今天还没听歌，允许从昨天起算连续天数（更符合直觉）
  if (!(daySecondsMap.get(toDayKey(cursor)) || 0)) {
    cursor.setDate(cursor.getDate() - 1)
  }
  while (toDayKey(cursor) >= startKey && (daySecondsMap.get(toDayKey(cursor)) || 0) > 0) {
    currentStreak += 1
    cursor.setDate(cursor.getDate() - 1)
  }

  // 构建图表序列
  const series: ArchiveBarPoint[] = []
  if (period === 'week') {
    const weekdays = ['日', '一', '二', '三', '四', '五', '六']
    for (let i = 0; i < 7; i++) {
      const d = new Date(startDate)
      d.setDate(startDate.getDate() + i)
      const k = toDayKey(d)
      series.push({
        key: k,
        label: i === 6 ? '今' : `周${weekdays[d.getDay()]}`,
        seconds: daySecondsMap.get(k) || 0,
      })
    }
  } else if (period === 'month') {
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(startDate)
      d.setDate(startDate.getDate() + i)
      const k = toDayKey(d)
      const dayNum = d.getDate()
      series.push({
        key: k,
        label: dayNum === 1 || dayNum % 5 === 0 || i === totalDays - 1 ? `${dayNum}` : '',
        seconds: daySecondsMap.get(k) || 0,
      })
    }
  } else {
    const monthTotals = new Array<number>(12).fill(0)
    for (const [k, sec] of daySecondsMap.entries()) {
      const parsed = parseDayKey(k)
      if (parsed && parsed.getFullYear() === today.getFullYear()) {
        monthTotals[parsed.getMonth()] += sec
      }
    }
    const maxMonth = today.getMonth()
    for (let m = 0; m <= maxMonth; m++) {
      series.push({
        key: `${today.getFullYear()}-${pad2(m + 1)}`,
        label: `${m + 1}月`,
        seconds: monthTotals[m],
      })
    }
  }

  const topTracks: ArchiveTrackStat[] = Array.from(trackMap.values())
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 10)
    .map((item) => ({
      ...item,
      share: totalSeconds > 0 ? item.seconds / totalSeconds : 0,
    }))

  const topArtists: ArchiveArtistStat[] = Array.from(artistMap.values())
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 8)
    .map((item) => ({
      name: item.name,
      seconds: Math.round(item.seconds),
      trackCount: item.trackIds.size,
      share: totalSeconds > 0 ? item.seconds / totalSeconds : 0,
    }))

  return {
    period,
    periodLabel,
    dateRangeLabel,
    totalSeconds,
    hoursText: (totalSeconds / 3600).toFixed(1),
    minutesText: String(Math.round(totalSeconds / 60)),
    activeDays,
    totalDays,
    longestStreak,
    currentStreak,
    uniqueTracks: trackMap.size,
    uniqueArtists: artistMap.size,
    busiestDay,
    topTracks,
    topArtists,
    series,
  }
}
