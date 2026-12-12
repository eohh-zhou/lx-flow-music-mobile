export type RoamChannelId =
  | 'personal'
  | 'qq_guess'
  | 'wy_fm'
  | 'chinese'
  | 'instrumental'
  | 'global'

export interface RoamChannelDef {
  id: RoamChannelId
  label: string
  subtitle: string
}

export const ROAM_CHANNELS: readonly RoamChannelDef[] = [
  { id: 'personal', label: '个性漫游', subtitle: 'QQ + 网易云 + 本地画像混合推荐' },
  { id: 'qq_guess', label: 'QQ 猜你喜欢', subtitle: 'QQ 音乐动态雷达与每日精选' },
  { id: 'wy_fm', label: '网易云 FM', subtitle: '网易云私人 FM 与相似旋律' },
  { id: 'chinese', label: '华语精选', subtitle: '口碑华语流行与经典金曲' },
  { id: 'instrumental', label: '深夜纯音', subtitle: '钢琴、轻音乐与治愈氛围纯音' },
  { id: 'global', label: '欧美日韩', subtitle: '海外流行热单与日韩精选' },
] as const

export interface RoamTrackItem {
  id: string
  signature: string
  musicInfo: LX.Music.MusicInfoOnline
  sourceTag: string
  channelId: RoamChannelId
}

export interface RoamSourceBucket {
  tag: string
  tracks: LX.Music.MusicInfoOnline[]
  weight?: number
}

export interface RoamFeedbackState {
  likedArtists: Map<string, number>
  skippedArtists: Map<string, number>
}

export const createRoamFeedbackState = (): RoamFeedbackState => ({
  likedArtists: new Map(),
  skippedArtists: new Map(),
})

export const normalizeRoamText = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, '')
    .replace(/\b(feat\.?|ft\.?|live|ver\.?|version|remix|instrumental)\b/g, '')
    .replace(/[\s·\-_/&、,，.。!！?？'’"“”]+/g, '')
    .trim()

export const buildRoamSignature = (name: unknown, singer: unknown): string => {
  const n = normalizeRoamText(name)
  const s = normalizeRoamText(singer)
  if (!n) return ''
  return `${n}::${s}`
}

export const extractPrimaryArtist = (singer: unknown): string => {
  const raw = String(singer ?? '').trim()
  if (!raw) return ''
  const first = raw.split(/[、/,&]+/)[0] ?? raw
  return normalizeRoamText(first)
}

export const recordRoamLikeFeedback = (feedback: RoamFeedbackState, singer: string) => {
  const artist = extractPrimaryArtist(singer)
  if (!artist) return
  feedback.likedArtists.set(artist, (feedback.likedArtists.get(artist) ?? 0) + 1)
  const prevSkip = feedback.skippedArtists.get(artist) ?? 0
  if (prevSkip > 0) feedback.skippedArtists.set(artist, Math.max(0, prevSkip - 1))
}

export const recordRoamSkipFeedback = (feedback: RoamFeedbackState, singer: string, weight = 1) => {
  const artist = extractPrimaryArtist(singer)
  if (!artist) return
  feedback.skippedArtists.set(artist, (feedback.skippedArtists.get(artist) ?? 0) + weight)
}

export const getArtistPreferenceBias = (feedback: RoamFeedbackState | undefined, singer: string): number => {
  if (!feedback) return 0
  const artist = extractPrimaryArtist(singer)
  if (!artist) return 0
  const likes = feedback.likedArtists.get(artist) ?? 0
  const skips = feedback.skippedArtists.get(artist) ?? 0
  return likes * 2 - skips * 2.5
}

/**
 * Interleave multi-source buckets into a diverse, deduplicated roam queue:
 * - Filters blocked and already-seen tracks
 * - Reorders each bucket slightly using real-time like/skip feedback
 * - Round-robin interleaves across buckets by weight
 * - Prevents consecutive tracks from the same primary artist whenever alternatives exist
 */
export const interleaveRoamTracks = ({
  buckets,
  channelId,
  seenSignatures,
  blockedSignatures,
  feedback,
  limit = 18,
  lastArtist = '',
}: {
  buckets: RoamSourceBucket[]
  channelId: RoamChannelId
  seenSignatures: Set<string>
  blockedSignatures: Set<string>
  feedback?: RoamFeedbackState
  limit?: number
  lastArtist?: string
}): RoamTrackItem[] => {
  const localSeen = new Set<string>(seenSignatures)

  // Prepare deduplicated per-bucket queues ordered gently by feedback bias
  const queues = buckets
    .map((bucket) => {
      const items: RoamTrackItem[] = []
      for (const musicInfo of bucket.tracks) {
        if (!musicInfo?.id || !musicInfo?.name) continue
        const signature = buildRoamSignature(musicInfo.name, musicInfo.singer)
        if (!signature || localSeen.has(signature) || blockedSignatures.has(signature)) continue
        localSeen.add(signature)
        items.push({
          id: `${channelId}_${musicInfo.source}_${musicInfo.id}_${signature.slice(0, 12)}`,
          signature,
          musicInfo,
          sourceTag: bucket.tag,
          channelId,
        })
      }
      if (feedback && items.length > 1) {
        items.sort((a, b) => {
          const biasA = getArtistPreferenceBias(feedback, a.musicInfo.singer)
          const biasB = getArtistPreferenceBias(feedback, b.musicInfo.singer)
          return biasB - biasA
        })
      }
      return {
        items,
        weight: Math.max(1, Math.min(3, Math.round(bucket.weight ?? 1))),
      }
    })
    .filter((q) => q.items.length > 0)

  const candidates: RoamTrackItem[] = []
  let progressed = true
  while (progressed && candidates.length < limit * 2) {
    progressed = false
    for (const q of queues) {
      for (let w = 0; w < q.weight; w++) {
        const next = q.items.shift()
        if (!next) break
        candidates.push(next)
        progressed = true
      }
    }
  }

  // Anti-clumping pass: avoid consecutive tracks by the same primary artist
  const result: RoamTrackItem[] = []
  const pool = [...candidates]
  let prevArtist = normalizeRoamText(lastArtist)

  while (pool.length > 0 && result.length < limit) {
    let pickIdx = 0
    if (prevArtist) {
      const altIdx = pool.findIndex((item) => {
        const a = extractPrimaryArtist(item.musicInfo.singer)
        return !a || a !== prevArtist
      })
      if (altIdx >= 0) pickIdx = altIdx
    }
    const [picked] = pool.splice(pickIdx, 1)
    result.push(picked)
    prevArtist = extractPrimaryArtist(picked.musicInfo.singer)
  }

  return result
}
