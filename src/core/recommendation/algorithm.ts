import type { ListeningLedger } from '@/core/player/listeningStats'

export type RecommendationVariety = 'familiar' | 'balanced' | 'explore'
export type RecommendationSource = 'wy' | 'tx' | 'bili'

export interface TrackSeed {
  id: string
  name: string
  singer: string
  albumName?: string
  interval?: string | null
  source?: string
}

export interface MobileTasteProfile {
  topArtists: Array<{ name: string; weight: number }>
  seedTracks: Array<{ name: string; singer: string; weight: number }>
  ownedSignatures: Set<string>
  recentSignatures: Set<string>
  ownedIds: Set<string>
  preferredDurationSec: number
  isEmpty: boolean
  summary: string
}

export interface RecommendationCandidate {
  musicInfo: LX.Music.MusicInfoOnline
  reason: string
  queryLabel: string
  baseScore?: number
}

export interface RankedRecommendation {
  id: string
  signature: string
  musicInfo: LX.Music.MusicInfoOnline
  reason: string
  score: number
  queryLabel: string
}

export interface RecommendationBatch {
  items: RankedRecommendation[]
  pool: RankedRecommendation[]
  updatedAt: number
  profileSummary: string
}

export const normalizeText = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, ' ')
    .replace(/[\s\-_'"`.,，。!！?？:：;；/|\\·•~]+/g, '')
    .trim()

export const primaryArtist = (singer: unknown): string => {
  const first = String(singer ?? '')
    .split(/\s*(?:、|\/|&|,|，|;|\||feat\.|ft\.)\s*/i)
    .map((s) => s.trim())
    .find(Boolean)
  return first || String(singer ?? '').trim()
}

export const trackSignature = (name: unknown, singer: unknown): string => {
  const n = normalizeText(name)
  const s = normalizeText(primaryArtist(singer))
  return `${n}::${s}`
}

export const durationSeconds = (interval: unknown): number => {
  if (typeof interval === 'number' && Number.isFinite(interval)) return interval
  const parts = String(interval ?? '')
    .trim()
    .split(':')
    .map((n) => Number(n))
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0
  return parts.reduce((acc, v) => acc * 60 + v, 0)
}

const NOISE_VERSION_RXP = /(?:伴奏|纯音乐|instrumental|karaoke|ktv|dj版|dj混音|慢摇|变速|0\.8x|1\.2x|sped\s*up|片段|铃声|试听)/i

export function buildMobileProfile(params: {
  referenceTracks: TrackSeed[]
  allOwnedTracks: TrackSeed[]
  listeningLedger?: ListeningLedger
  playHistory?: TrackSeed[]
}): MobileTasteProfile {
  const { referenceTracks, allOwnedTracks, listeningLedger = {}, playHistory = [] } = params
  const ownedSignatures = new Set<string>()
  const ownedIds = new Set<string>()
  const recentSignatures = new Set<string>()

  for (const t of allOwnedTracks) {
    if (t.id) ownedIds.add(t.id)
    const sig = trackSignature(t.name, t.singer)
    if (sig !== '::') ownedSignatures.add(sig)
  }

  for (const t of playHistory.slice(0, 60)) {
    const sig = trackSignature(t.name, t.singer)
    if (sig !== '::') recentSignatures.add(sig)
  }

  const artistWeight = new Map<string, { display: string; weight: number }>()
  const seedTrackMap = new Map<string, { name: string; singer: string; weight: number }>()
  const durations: number[] = []

  const addArtist = (rawSinger: string, w: number) => {
    const parts = String(rawSinger ?? '')
      .split(/\s*(?:、|\/|&|,|，|;|\|)\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '未知歌手' && s.toLowerCase() !== 'unknown')
    if (!parts.length) return
    const each = w / Math.min(parts.length, 3)
    for (const part of parts.slice(0, 3)) {
      const k = normalizeText(part)
      if (!k) continue
      const cur = artistWeight.get(k)
      if (cur) {
        cur.weight += each
      } else {
        artistWeight.set(k, { display: part, weight: each })
      }
    }
  }

  const addSeed = (name: string, singer: string, w: number) => {
    const cleanName = String(name ?? '').trim()
    const cleanSinger = primaryArtist(singer)
    if (!cleanName || !cleanSinger) return
    const sig = trackSignature(cleanName, cleanSinger)
    const cur = seedTrackMap.get(sig)
    if (cur) cur.weight += w
    else seedTrackMap.set(sig, { name: cleanName, singer: cleanSinger, weight: w })
  }

  // 1. 参考歌单权重
  for (const t of referenceTracks.slice(0, 400)) {
    addArtist(t.singer, 1.4)
    addSeed(t.name, t.singer, 1.2)
    const d = durationSeconds(t.interval)
    if (d >= 90 && d <= 540) durations.push(d)
  }

  // 2. 听歌时长账本（近 60 天加权最高）
  const ledgerDays = Object.entries(listeningLedger).sort(([a], [b]) => b.localeCompare(a)).slice(0, 60)
  for (let i = 0; i < ledgerDays.length; i++) {
    const [, day] = ledgerDays[i]
    const recencyFactor = i < 7 ? 1.8 : i < 30 ? 1.3 : 0.9
    for (const info of Object.values(day?.tracks || {})) {
      const mins = Math.min((Number(info?.seconds) || 0) / 60, 45)
      if (mins < 0.5) continue
      const weight = Math.log1p(mins) * recencyFactor
      addArtist(info.singer, weight * 1.5)
      addSeed(info.name, info.singer, weight)
      if (i < 14) {
        const sig = trackSignature(info.name, info.singer)
        if (sig !== '::') recentSignatures.add(sig)
      }
    }
  }

  // 3. 最近播放记录补充
  for (let i = 0; i < Math.min(playHistory.length, 40); i++) {
    const t = playHistory[i]
    const w = i < 10 ? 1.5 : 0.8
    addArtist(t.singer, w)
    addSeed(t.name, t.singer, w)
  }

  const topArtists = Array.from(artistWeight.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12)
    .map((item) => ({ name: item.display, weight: Number(item.weight.toFixed(2)) }))

  const seedTracks = Array.from(seedTrackMap.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 10)

  durations.sort((a, b) => a - b)
  const preferredDurationSec = durations.length ? durations[Math.floor(durations.length / 2)] : 240

  const isEmpty = topArtists.length === 0 && seedTracks.length === 0
  const summary = isEmpty
    ? '暂未积累足够听歌记录，将为你推荐高口碑精选曲目'
    : `基于 ${topArtists
        .slice(0, 4)
        .map((a) => a.name)
        .join('、')} 等 ${topArtists.length} 位常听歌手与歌单画像`

  return {
    topArtists,
    seedTracks,
    ownedSignatures,
    recentSignatures,
    ownedIds,
    preferredDurationSec,
    isEmpty,
    summary,
  }
}

export interface SearchPlanItem {
  keyword: string
  label: string
  reason: string
  weight: number
}

const FALLBACK_SEEDS: SearchPlanItem[] = [
  { keyword: '华语 精选 热歌', label: '热门精选', reason: '高口碑华语精选单曲', weight: 1.0 },
  { keyword: '独立流行 轻缓', label: '氛围探索', reason: '适合随时点开的氛围流行', weight: 0.95 },
  { keyword: 'R&B 治愈 夜晚', label: '夜色律动', reason: '顺滑耐听的 R&B 旋律', weight: 0.9 },
  { keyword: '日语 动漫 抒情', label: '跨语种精选', reason: '口碑极佳的日系抒情佳作', weight: 0.85 },
]

export function buildSearchPlan(
  profile: MobileTasteProfile,
  variety: RecommendationVariety = 'balanced',
  customHint = ''
): SearchPlanItem[] {
  const plans: SearchPlanItem[] = []
  const hint = String(customHint ?? '').trim()
  if (hint) {
    plans.push({
      keyword: hint,
      label: '自定义偏好',
      reason: `契合你输入的「${hint.slice(0, 16)}」偏好`,
      weight: 1.5,
    })
  }

  if (profile.isEmpty) {
    return [...plans, ...FALLBACK_SEEDS].slice(0, 6)
  }

  const artistSlots = variety === 'familiar' ? 5 : variety === 'balanced' ? 4 : 3
  const topArtists = profile.topArtists.slice(0, Math.min(8, artistSlots + 2))
  for (let i = 0; i < Math.min(artistSlots, topArtists.length); i++) {
    const a = topArtists[i]
    plans.push({
      keyword: a.name,
      label: `常听歌手 · ${a.name}`,
      reason: `你常听 ${a.name}，推荐未收录的精选作品`,
      weight: 1.3 - i * 0.08,
    })
  }

  // 关联扩展词，帮助发现新歌手而非局限于已有歌手
  const exploreSuffixes = variety === 'explore' ? ['相似风格', '宝藏单曲', '独立音乐'] : ['热门单曲', '相似风格']
  for (let i = 0; i < Math.min(2, profile.seedTracks.length); i++) {
    const seed = profile.seedTracks[i]
    const suffix = exploreSuffixes[i % exploreSuffixes.length]
    plans.push({
      keyword: `${seed.singer} ${suffix}`,
      label: `延伸发现 · ${seed.name}`,
      reason: `由《${seed.name}》延伸出的同氛围推荐`,
      weight: variety === 'explore' ? 1.25 : 1.05,
    })
  }

  if (variety !== 'familiar') {
    plans.push({
      keyword: topArtists[0] ? `${topArtists[0].name} 合作` : '宝藏 华语 独立',
      label: '跨界探索',
      reason: '拓展你常听风格之外的新鲜声音',
      weight: variety === 'explore' ? 1.2 : 0.9,
    })
  }

  return plans.slice(0, 7)
}

export function scoreAndSelectRecommendations(params: {
  candidates: RecommendationCandidate[]
  profile: MobileTasteProfile
  blockedSignatures: Set<string>
  avoidRecent: boolean
  variety: RecommendationVariety
  targetCount?: number
  poolSize?: number
}): { items: RankedRecommendation[]; pool: RankedRecommendation[] } {
  const {
    candidates,
    profile,
    blockedSignatures,
    avoidRecent,
    variety,
    targetCount = 24,
    poolSize = 48,
  } = params

  const topArtistKeys = new Map(profile.topArtists.map((a, idx) => [normalizeText(a.name), 1 - idx * 0.06]))
  const dedup = new Map<string, RankedRecommendation>()

  for (const cand of candidates) {
    const info = cand.musicInfo
    if (!info?.id || !info?.name) continue
    if (profile.ownedIds.has(info.id)) continue
    const sig = trackSignature(info.name, info.singer)
    if (sig === '::') continue
    if (profile.ownedSignatures.has(sig)) continue
    if (blockedSignatures.has(sig)) continue
    if (avoidRecent && profile.recentSignatures.has(sig)) continue

    let score = (cand.baseScore ?? 1) * 50

    // 噪音版本降权
    if (NOISE_VERSION_RXP.test(info.name)) score -= 35

    // 时长合理性加分
    const sec = durationSeconds(info.interval)
    if (sec > 0) {
      if (sec < 75 || sec > 600) score -= 22
      else {
        const diff = Math.abs(sec - profile.preferredDurationSec)
        score += Math.max(0, 12 - diff / 25)
      }
    }

    // 歌手亲和度按 variety 调节
    const artistKey = normalizeText(primaryArtist(info.singer))
    const affinity = topArtistKeys.get(artistKey) ?? 0
    if (affinity > 0) {
      if (variety === 'familiar') score += 28 * affinity
      else if (variety === 'balanced') score += 16 * affinity
      else score += 4 * affinity
    } else if (variety === 'explore') {
      score += 14 // 探索模式鼓励新歌手
    }

    // 有封面 / 高音质小幅加权
    if (info.meta?.picUrl) score += 4
    if (info.meta?._qualitys?.flac || info.meta?._qualitys?.['320k']) score += 4

    const existing = dedup.get(sig)
    if (!existing || score > existing.score) {
      dedup.set(sig, {
        id: info.id,
        signature: sig,
        musicInfo: info,
        reason: cand.reason,
        score: Number(score.toFixed(2)),
        queryLabel: cand.queryLabel,
      })
    }
  }

  // MMR 贪心多样性选择（控制同歌手与同查询标签占比）
  const remaining = Array.from(dedup.values()).sort((a, b) => b.score - a.score)
  const maxPerArtist = variety === 'familiar' ? 3 : variety === 'balanced' ? 2 : 1
  const ordered: RankedRecommendation[] = []
  const artistCounts = new Map<string, number>()
  const labelCounts = new Map<string, number>()

  const pickPass = (strictArtistCap: boolean) => {
    for (let i = 0; i < remaining.length && ordered.length < targetCount + poolSize; ) {
      let bestIdx = -1
      let bestEff = -Infinity
      const windowEnd = Math.min(remaining.length, 40)
      for (let j = 0; j < windowEnd; j++) {
        const item = remaining[j]
        const ak = normalizeText(primaryArtist(item.musicInfo.singer)) || item.id
        const aCount = artistCounts.get(ak) ?? 0
        if (strictArtistCap && aCount >= maxPerArtist) continue
        const lCount = labelCounts.get(item.queryLabel) ?? 0
        const eff = item.score - aCount * 14 - lCount * 3.5
        if (eff > bestEff) {
          bestEff = eff
          bestIdx = j
        }
      }
      if (bestIdx === -1) break
      const [chosen] = remaining.splice(bestIdx, 1)
      ordered.push(chosen)
      const ak = normalizeText(primaryArtist(chosen.musicInfo.singer)) || chosen.id
      artistCounts.set(ak, (artistCounts.get(ak) ?? 0) + 1)
      labelCounts.set(chosen.queryLabel, (labelCounts.get(chosen.queryLabel) ?? 0) + 1)
    }
  }

  pickPass(true)
  if (ordered.length < targetCount) pickPass(false)

  return {
    items: ordered.slice(0, targetCount),
    pool: ordered.slice(targetCount, targetCount + poolSize),
  }
}

export interface DismissResult {
  items: RankedRecommendation[]
  pool: RankedRecommendation[]
  removed: RankedRecommendation
  removedIndex: number
  replacement: RankedRecommendation | null
}

export function dismissRecommendationItem(
  items: RankedRecommendation[],
  pool: RankedRecommendation[],
  id: string
): DismissResult | null {
  const index = items.findIndex((item) => item.id === id)
  if (index === -1) return null
  const removed = items[index]
  const nextItems = [...items]
  const nextPool = [...pool]
  const existingSigs = new Set(items.map((i) => i.signature))
  const replacementIndex = nextPool.findIndex(
    (cand) => cand.signature !== removed.signature && !existingSigs.has(cand.signature)
  )
  let replacement: RankedRecommendation | null = null
  if (replacementIndex !== -1) {
    replacement = nextPool.splice(replacementIndex, 1)[0]
    nextItems.splice(index, 1, replacement)
  } else {
    nextItems.splice(index, 1)
  }
  return {
    items: nextItems,
    pool: nextPool,
    removed,
    removedIndex: index,
    replacement,
  }
}

export function restoreDismissedItem(
  items: RankedRecommendation[],
  pool: RankedRecommendation[],
  dismissed: DismissResult
): { items: RankedRecommendation[]; pool: RankedRecommendation[] } {
  const nextItems = [...items]
  const nextPool = [...pool]
  if (dismissed.replacement) {
    const repIdx = nextItems.findIndex((i) => i.id === dismissed.replacement!.id)
    if (repIdx !== -1) {
      const [rep] = nextItems.splice(repIdx, 1)
      nextPool.unshift(rep)
    }
  }
  const insertAt = Math.min(dismissed.removedIndex, nextItems.length)
  if (!nextItems.some((i) => i.id === dismissed.removed.id)) {
    nextItems.splice(insertAt, 0, dismissed.removed)
  }
  return { items: nextItems, pool: nextPool }
}
