import type { ListeningLedger } from './listeningStats'

export type SeasonKey = 'spring' | 'summer' | 'autumn' | 'winter'

export interface AnnualTrackItem {
  id: string
  key: string
  name: string
  singer: string
  source: string
  seconds: number
  plays: number
  completed: number
  skipped: number
  cover: string
  firstDate: string
  share: number
}

export interface AnnualArtistItem {
  name: string
  seconds: number
  plays: number
  trackCount: number
  share: number
  cover: string
  topTrackName: string
}

export interface AnnualMonthEntry {
  month: number // 1..12
  seconds: number
  activeDays: number
  topArtist: string
  topTrackName: string
  cover: string
}

export interface AnnualSeasonEntry {
  key: SeasonKey
  label: string
  keyword: string
  quote: string
  seconds: number
  percent: number
  topTrackName: string
  topArtist: string
  cover: string
}

export interface AnnualKeywordItem {
  word: string
  count: number
}

export interface AnnualSourceItem {
  source: string
  label: string
  seconds: number
  percent: number
  trackCount: number
  topTrackName: string
}

export interface AnnualAchievement {
  id: string
  title: string
  subtitle: string
  metric: string
  accent: string
}

export interface AnnualPersonality {
  code: string
  title: string
  tagline: string
  soulColorName: string
  soulColorHex: string
  soulColorDesc: string
  musicAge: number
  musicAgeTag: string
  dimensions: Array<{ label: string; percent: number }>
  activePeriodLabel: string
  activePeriodEn: string
}

export interface AnnualHeatmapDay {
  date: string
  month: number
  day: number
  seconds: number
  level: 0 | 1 | 2 | 3 | 4
}

export interface AnnualReportData {
  year: string
  hasData: boolean
  firstDate: string
  lastDate: string
  companionDays: number
  totalSeconds: number
  totalMinutes: number
  totalHoursText: string
  activeDays: number
  longestStreak: number
  uniqueTracks: number
  uniqueArtists: number
  totalPlays: number
  completionRate: number
  summaryComment: string
  busiestDay: { date: string; seconds: number; minutes: number } | null
  lateNightHighlight: {
    hasLateNight: boolean
    hour: number
    hourLabel: string
    seconds: number
    trackName: string
    singer: string
    cover: string
    dateLabel: string
  } | null
  peakHour: number
  peakHourRange: string
  peakPeriodName: string
  peakPeriodQuote: string
  hours: number[]
  peakMonth: number
  emptyMonths: number
  months: AnnualMonthEntry[]
  heatmapByMonth: AnnualHeatmapDay[][]
  seasons: AnnualSeasonEntry[]
  dominantSeason: AnnualSeasonEntry
  topTracks: AnnualTrackItem[]
  topArtists: AnnualArtistItem[]
  keywords: AnnualKeywordItem[]
  sources: AnnualSourceItem[]
  achievements: AnnualAchievement[]
  personality: AnnualPersonality
  collageCovers: string[]
}

const SEASON_META: Record<SeasonKey, { label: string; months: number[]; keyword: string; quote: string }> = {
  spring: { label: '春', months: [3, 4, 5], keyword: '复苏', quote: '春风掠过耳畔，新生的旋律悄然发芽' },
  summer: { label: '夏', months: [6, 7, 8], keyword: '炽热', quote: '盛夏光影漫长，每一段副歌都闪着光' },
  autumn: { label: '秋', months: [9, 10, 11], keyword: '从容', quote: '你随着悠扬的旋律，慢慢走进秋日深处' },
  winter: { label: '冬', months: [12, 1, 2], keyword: '温柔', quote: '冬夜漫长微凉，耳机里一直亮着暖光' },
}

const SOURCE_LABELS: Record<string, string> = {
  wy: '网易云音乐',
  tx: 'QQ 音乐',
  bili: 'B 站音乐',
  kw: '酷我音乐',
  kg: '酷狗音乐',
  mg: '咪咕音乐',
  local: '本地曲库',
}

const STOP_WORDS = new Set([
  '的', '了', '和', '与', '在', '是', '我', '你', '他', '她', '它', '们', '这', '那', '之', '不', '也', '都',
  '把', '被', '给', '让', '向', '到', '去', '来', '中', '上', '下', '大', '小', '一', '二', '三', '个', '有',
  '无', '为', '所', '着', '过', '呢', '吧', '啊', '呀', '哦', '嗯', '纯', '版', '原', '唱', '伴', '奏', '现',
  '场', '翻', '剧', '集', '插', '曲', '主', '题', '片', '尾', '头', '动', '画', '电', '影', '游', '戏', '联',
  'live', 'feat', 'ft', 'remix', 'ver', 'version', 'acoustic', 'instrumental', 'ost', 'bgm', 'dj',
  'the', 'and', 'for', 'you', 'with', 'from', 'that', 'this', 'your', 'are', 'was', 'all', 'out', 'not',
  'official', 'audio', 'video', 'music', 'song', 'cover', 'mix', 'edit', 'radio', 'demo', 'pt', 'vol',
  '完整版', '纯音乐', '伴奏', '现场版', '翻唱', '原唱', '官方', '正式版', '高清', '无损', '国语', '粤语',
])

const POETIC_WORDS = [
  '自由', '浪漫', '月光', '喜欢', '城市', '快乐', '幻想', '温柔', '时光', '世界', '夜晚', '星光', '大海',
  '梦想', '青春', '夏天', '秋天', '冬天', '春天', '回忆', '思念', '永远', '故事', '远方', '微风', '烟火',
  '孤独', '勇敢', '晴天', '雨天', '彩虹', '星河', '秘密', '心跳', '相遇', '告别', '等待', '奔跑', '光年',
  '天空', '晚风', '银河', '玫瑰', '人间', '理想', '少年', '花海', '落日', '清晨', '黄昏', '奇迹', '呼吸',
  '爱', '梦', '光', '风', '夜', '星', '海', '花', '雨', '雪', '心', '云', '月', '火', '歌',
]

const pad2 = (n: number) => String(n).padStart(2, '0')

export const formatAnnualHours = (seconds: number): string => {
  const h = Math.max(0, Number(seconds) || 0) / 3600
  if (h > 0 && h < 0.1) return '<0.1'
  return h >= 100 ? String(Math.round(h)) : h.toFixed(1)
}

const splitArtists = (raw: string): string[] => {
  const text = String(raw ?? '').trim()
  if (!text) return []
  return text
    .split(/\s*(?:、|\/|&|,|，|;|\||feat\.|ft\.)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.toLowerCase() !== 'unknown' && s !== '未知歌手')
}

const cleanTrackTitleForKeywords = (title: string): string =>
  String(title || '')
    .replace(/[（(【[][^）)\]】]{0,40}[）)\]】]/g, ' ')
    .replace(/\b(?:feat\.?|ft\.?|live|remix|version|ver\.?|ost|bgm|acoustic|instrumental|cover|dj)\b/gi, ' ')
    .trim()

export const extractAnnualKeywords = (
  tracks: Array<{ name: string; plays: number; seconds: number }>,
  limit = 9
): AnnualKeywordItem[] => {
  const scores = new Map<string, number>()
  const addScore = (word: string, weight: number) => {
    const clean = word.trim()
    if (!clean) return
    const lower = clean.toLowerCase()
    if (STOP_WORDS.has(lower)) return
    scores.set(clean, (scores.get(clean) ?? 0) + weight)
  }

  for (const track of tracks) {
    const cleaned = cleanTrackTitleForKeywords(track.name)
    if (!cleaned) continue
    const weight = Math.max(1, Math.min(8, Math.round(track.plays || track.seconds / 180 || 1)))

    let matchedPoetic = false
    for (const kw of POETIC_WORDS) {
      if (kw.length >= 2 && cleaned.includes(kw)) {
        addScore(kw, weight * 2)
        matchedPoetic = true
      }
    }

    const zhChunks = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) ?? []
    for (const chunk of zhChunks) {
      if (chunk.length <= 4 && !STOP_WORDS.has(chunk)) {
        addScore(chunk, weight)
      } else if (chunk.length >= 2) {
        for (let i = 0; i <= chunk.length - 2; i++) {
          const bi = chunk.slice(i, i + 2)
          if (!STOP_WORDS.has(bi) && !STOP_WORDS.has(bi[0]) && !STOP_WORDS.has(bi[1])) {
            addScore(bi, Math.max(1, Math.round(weight * 0.6)))
          }
        }
      }
    }

    if (!matchedPoetic) {
      for (const kw of POETIC_WORDS) {
        if (kw.length === 1 && cleaned.includes(kw)) {
          addScore(kw, Math.max(1, Math.round(weight * 0.8)))
        }
      }
    }

    const enWords = cleaned.match(/[A-Za-z]{3,14}/g) ?? []
    for (const raw of enWords) {
      const lower = raw.toLowerCase()
      if (!STOP_WORDS.has(lower)) {
        const display = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()
        addScore(display, weight)
      }
    }
  }

  const ranked = [...scores.entries()].sort(
    (a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0])
  )

  const selected: AnnualKeywordItem[] = []
  for (const [word, count] of ranked) {
    if (selected.some((item) => item.word.includes(word) || word.includes(item.word))) continue
    selected.push({ word, count })
    if (selected.length >= limit) break
  }

  if (!selected.length) {
    return [
      { word: '旋律', count: 1 },
      { word: '时光', count: 1 },
      { word: '陪伴', count: 1 },
    ]
  }
  return selected
}

const describePeakPeriod = (hour: number): { name: string; en: string; quote: string } => {
  if (hour >= 0 && hour < 6) {
    return {
      name: '深夜',
      en: 'LATE NIGHT',
      quote: '万籁俱寂的深夜，你把最真实的心事交给了耳机里的旋律',
    }
  }
  if (hour >= 6 && hour < 12) {
    return {
      name: '清晨上午',
      en: 'MORNING GLOW',
      quote: '迎着晨光按下播放键，音乐是你开启每一天的温柔仪式',
    }
  }
  if (hour >= 12 && hour < 18) {
    return {
      name: '午后时光',
      en: 'AFTERNOON BREEZE',
      quote: '在忙碌与微风交织的午后，旋律替你保留了一方专注的天地',
    }
  }
  return {
    name: '傍晚与夜晚',
    en: 'EVENING VIBES',
    quote: '夜幕降临时，你用喜欢的歌住进了属于自己的小宇宙',
  }
}

const computePersonality = (params: {
  uniqueTracks: number
  uniqueArtists: number
  longestStreak: number
  peakHour: number
  topTrackShare: number
  completionRate: number
  sourceCount: number
  dominantSeason: SeasonKey
}): AnnualPersonality => {
  const {
    uniqueTracks,
    uniqueArtists,
    longestStreak,
    peakHour,
    topTrackShare,
    completionRate,
    sourceCount,
    dominantSeason,
  } = params

  const nightOwl = peakHour >= 21 || peakHour < 5
  const explorerRatio = uniqueTracks > 0 ? Math.min(1, uniqueArtists / Math.max(1, uniqueTracks * 0.55)) : 0.5
  const loyalScore = Math.min(1, topTrackShare * 2.5 + (longestStreak >= 7 ? 0.25 : longestStreak / 28))
  const deepListen = Math.min(1, Math.max(0.25, completionRate || 0.65))

  const ie = nightOwl ? 'I' : 'E'
  const sn = explorerRatio >= 0.52 || sourceCount >= 3 ? 'N' : 'S'
  const tf = deepListen >= 0.7 ? 'F' : 'T'
  const jp = loyalScore >= 0.42 || longestStreak >= 5 ? 'J' : 'P'
  const code = `${ie}${sn}${tf}${jp}`

  const archetypeMap: Record<string, { title: string; tagline: string; color: string; hex: string; desc: string }> = {
    ISFJ: { title: '守卫者', tagline: '你的听歌原则：喜欢有始，也有始终', color: '晨曦暖橙', hex: '#F36B3F', desc: '温暖且长情，总把偏爱的旋律留在身边反复回味' },
    INFJ: { title: '深夜造梦家', tagline: '在寂静时刻，听见别人未曾察觉的情绪光影', color: '暮霭幻紫', hex: '#8B5CF6', desc: '深邃而敏感，音乐是你与内心世界对话的秘密通道' },
    INFP: { title: '温柔漫游者', tagline: '跟着心情漂流，每一首歌都是一段小小奇遇', color: '雾岚薰紫', hex: '#A78BFA', desc: '浪漫又自由，总能在冷门角落发现打动灵魂的声音' },
    INTJ: { title: '独立鉴赏家', tagline: '审美克制而笃定，只为真正共鸣的旋律停留', color: '深海靛蓝', hex: '#3B82F6', desc: '冷静理性，拥有清晰独立的音乐品位与节奏感' },
    INTP: { title: '声景探索者', tagline: '好奇心从不设限，你的曲库像一座不断扩张的宇宙', color: '极光青蓝', hex: '#06B6D4', desc: '跳脱多元，擅长跨越风格与平台挖掘惊喜佳作' },
    ISTJ: { title: '时光收藏家', tagline: '把日常点滴装订成册，让好歌陪你稳稳前行', color: '琥珀暖棕', hex: '#D97706', desc: '沉稳专注，习惯在固定时刻用熟悉的旋律安放思绪' },
    ISTP: { title: '直觉节奏控', tagline: '不拘泥于标签，前奏响起三秒就知道对不对味', color: '松霜薄荷', hex: '#10B981', desc: '随性利落，偏爱干净直接、耐听上头的纯粹节拍' },
    ISFP: { title: '光影诗人', tagline: '用耳朵捕捉四季温度，把每一天过成电影配乐', color: '落日绯粉', hex: '#EC4899', desc: '细腻感性，对旋律里的氛围与情绪有着天然直觉' },
    ENFP: { title: '灵感追光者', tagline: '热情奔赴每一首新歌，耳朵永远保持新鲜与雀跃', color: '蜜桃珊瑚', hex: '#F97316', desc: '明亮鲜活，你的播放列表永远充满生命力与感染力' },
    ENFJ: { title: '共鸣领航员', tagline: '用音乐连接情绪与记忆，总能挑中全场最动听的那一首', color: '玫瑰绯红', hex: '#E11D48', desc: '炽热包容，偏爱充满力量与温度的动人旋律' },
    ENTP: { title: '跨界玩家', tagline: '不被单一曲风定义，哪里有惊喜就听向哪里', color: '电光紫蓝', hex: '#6366F1', desc: '思维跳脱，热衷在不同平台与流派之间自由穿梭' },
    ENTJ: { title: '节奏掌控者', tagline: '高效而笃定，连听歌都带着清晰的能量场', color: '耀金赤红', hex: '#DC2626', desc: '果断昂扬，偏爱节奏鲜明、鼓舞人心的力量之声' },
    ESFJ: { title: '氛围主理人', tagline: '你常听的旋律明快亲切，总能带来愉悦的日常氛围', color: '樱霞柔粉', hex: '#F43F5E', desc: '亲切温暖，擅长用好歌点亮身边每个普通时刻' },
    ESFP: { title: '生活享乐派', tagline: '听歌这件事，你主打一个兴之所至、快乐至上', color: '向阳暖金', hex: '#F59E0B', desc: '自在洒脱，每一段旋律都是此刻好心情的最佳注脚' },
    ESTJ: { title: '日常秩序师', tagline: '节奏感拉满，用固定的音乐习惯串起充实的一年', color: '澄空蔚蓝', hex: '#2563EB', desc: '自律从容，让音乐成为工作与生活里最可靠的拍档' },
    ESTP: { title: '热浪冲浪手', tagline: '敏锐捕捉当下最上头的旋律，绝不错过任何高光节拍', color: '炽焰橘红', hex: '#EA580C', desc: '充满活力，追求酣畅淋漓的听觉爽感与新鲜节奏' },
  }

  const chosen = archetypeMap[code] ?? archetypeMap.ISFJ
  const rawExplore = Math.round(20 + explorerRatio * 35)
  const rawLoyal = Math.round(20 + loyalScore * 35)
  const rawDepth = Math.max(15, 100 - rawExplore - rawLoyal)
  const sum = rawExplore + rawLoyal + rawDepth
  const p1 = Math.round((rawExplore / sum) * 100)
  const p2 = Math.round((rawLoyal / sum) * 100)
  const p3 = Math.max(1, 100 - p1 - p2)

  const rawAge = 24.5 - (explorerRatio - 0.5) * 8 + (loyalScore - 0.35) * 6 + (dominantSeason === 'winter' ? 0.8 : -0.4)
  const musicAge = Math.round(Math.max(17.5, Math.min(34.5, rawAge)) * 10) / 10
  const musicAgeTag =
    musicAge < 22
      ? '探索音乐时，你总带着几分青春冒险精神'
      : musicAge <= 27
        ? '在新鲜与经典之间，你找到了刚刚好的共鸣频率'
        : '你偏爱耐得住时间沉淀的旋律，品味从容而笃定'

  const periodDesc = describePeakPeriod(peakHour)
  return {
    code,
    title: chosen.title,
    tagline: chosen.tagline,
    soulColorName: chosen.color,
    soulColorHex: chosen.hex,
    soulColorDesc: chosen.desc,
    musicAge,
    musicAgeTag,
    dimensions: [
      { label: '多元探索', percent: p1 },
      { label: '长期主义', percent: p2 },
      { label: '情感深度', percent: p3 },
    ],
    activePeriodLabel: periodDesc.name,
    activePeriodEn: periodDesc.en,
  }
}

const buildHeatmap = (year: string, daySecondsMap: Map<string, number>): AnnualHeatmapDay[][] => {
  const y = Number(year) || new Date().getFullYear()
  const maxDaySec = Math.max(1, ...daySecondsMap.values())
  const byMonth: AnnualHeatmapDay[][] = []
  for (let m = 1; m <= 12; m++) {
    const daysInMonth = new Date(y, m, 0).getDate()
    const cells: AnnualHeatmapDay[] = []
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${y}-${pad2(m)}-${pad2(d)}`
      const sec = daySecondsMap.get(date) ?? 0
      let level: 0 | 1 | 2 | 3 | 4 = 0
      if (sec > 0) {
        const ratio = sec / maxDaySec
        if (ratio >= 0.75) level = 4
        else if (ratio >= 0.45) level = 3
        else if (ratio >= 0.2) level = 2
        else level = 1
      }
      cells.push({ date, month: m, day: d, seconds: sec, level })
    }
    byMonth.push(cells)
  }
  return byMonth
}

export function getAvailableAnnualYears(ledger: ListeningLedger, now: Date = new Date()): string[] {
  const currentYear = String(now.getFullYear())
  const years = new Set<string>([currentYear])
  for (const [dateKey, day] of Object.entries(ledger || {})) {
    if (!day || (Number(day.seconds) || 0) <= 0) continue
    const y = dateKey.slice(0, 4)
    if (/^\d{4}$/.test(y) && y <= currentYear) years.add(y)
  }
  return [...years].sort((a, b) => b.localeCompare(a))
}

export function buildMobileAnnualReport(
  ledger: ListeningLedger,
  year: string,
  options?: {
    coverByTrackId?: Map<string, string>
    coverByArtist?: Map<string, string>
  }
): AnnualReportData {
  const coverByTrackId = options?.coverByTrackId ?? new Map<string, string>()
  const coverByArtist = options?.coverByArtist ?? new Map<string, string>()
  const prefix = `${year}-`

  const resolveCover = (id: string, source: string, singer: string) => {
    const direct = coverByTrackId.get(id) || coverByTrackId.get(`${source}:${id}`) || ''
    if (direct) return direct
    const firstArtist = splitArtists(singer)[0]?.toLowerCase() || ''
    return firstArtist ? (coverByArtist.get(firstArtist) ?? '') : ''
  }

  let totalSeconds = 0
  let totalPlays = 0
  let totalCompleted = 0
  const daySecondsMap = new Map<string, number>()
  let busiestDay: { date: string; seconds: number; minutes: number } | null = null
  const hours = Array(24).fill(0) as number[]
  const sourceSecondsMap = new Map<string, number>()

  const trackAgg = new Map<
    string,
    { id: string; name: string; singer: string; source: string; seconds: number; plays: number; completed: number; skipped: number; firstDate: string }
  >()
  const artistAgg = new Map<
    string,
    { name: string; seconds: number; plays: number; trackIds: Set<string> }
  >()
  const monthTrackAgg = Array.from({ length: 12 }, () => new Map<string, { name: string; singer: string; id: string; source: string; seconds: number }>())
  const monthArtistAgg = Array.from({ length: 12 }, () => new Map<string, { name: string; seconds: number }>())
  const monthSeconds = Array(12).fill(0) as number[]
  const monthActiveDays = Array(12).fill(0) as number[]

  let bestLateDay = ''
  let bestLateHour = -1
  let bestLateHourSec = 0
  let bestLateTrack: { name: string; singer: string; id: string; source: string } | null = null

  const sortedEntries = Object.entries(ledger || {})
    .filter(([dateKey, day]) => dateKey.startsWith(prefix) && day && (Number(day.seconds) || 0) > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))

  for (const [dateKey, day] of sortedEntries) {
    const sec = Number(day.seconds) || 0
    totalSeconds += sec
    daySecondsMap.set(dateKey, sec)
    if (!busiestDay || sec > busiestDay.seconds) {
      busiestDay = { date: dateKey, seconds: sec, minutes: Math.max(1, Math.round(sec / 60)) }
    }

    const mIdx = Math.max(0, Math.min(11, Number(dateKey.slice(5, 7)) - 1))
    monthSeconds[mIdx] += sec
    monthActiveDays[mIdx] += 1

    if (Array.isArray(day.hours) && day.hours.length === 24) {
      for (let h = 0; h < 24; h++) {
        hours[h] += Number(day.hours[h]) || 0
      }
      for (const lh of [2, 3, 1, 0, 4, 23]) {
        const hs = Number(day.hours[lh]) || 0
        if (hs > bestLateHourSec) {
          bestLateHourSec = hs
          bestLateHour = lh
          bestLateDay = dateKey
          const dayTopTrack = Object.entries(day.tracks || {})
            .sort((a, b) => (Number(b[1]?.seconds) || 0) - (Number(a[1]?.seconds) || 0))[0]
          if (dayTopTrack) {
            const cleanId = dayTopTrack[0].replace(/^track:/, '')
            bestLateTrack = {
              id: cleanId,
              source: dayTopTrack[1]?.source || cleanId.split('_')[0] || 'local',
              name: dayTopTrack[1]?.name || '未知歌曲',
              singer: dayTopTrack[1]?.singer || '未知歌手',
            }
          }
        }
      }
    }

    let accounted = 0
    for (const [rawKey, info] of Object.entries(day.tracks || {})) {
      const tSec = Number(info?.seconds) || 0
      if (tSec <= 0) continue
      accounted += tSec
      const id = rawKey.replace(/^track:/, '')
      const source = info?.source || (['tx', 'wy', 'bili', 'kw', 'kg', 'mg', 'local'].includes(id.split('_')[0]) ? id.split('_')[0] : 'local')
      const name = String(info?.name || '').trim() || '未知歌曲'
      const singer = String(info?.singer || '').trim() || '未知歌手'
      const plays = Number(info?.plays) > 0 ? Math.floor(Number(info.plays)) : Math.max(1, Math.round(tSec / 180))
      const completed = Math.floor(Number(info?.completed) || 0)
      const skipped = Math.floor(Number(info?.skipped) || 0)

      totalPlays += plays
      totalCompleted += completed
      sourceSecondsMap.set(source, (sourceSecondsMap.get(source) ?? 0) + tSec)

      const prevT = trackAgg.get(id)
      if (prevT) {
        prevT.seconds += tSec
        prevT.plays += plays
        prevT.completed += completed
        prevT.skipped += skipped
        if (dateKey < prevT.firstDate) prevT.firstDate = dateKey
      } else {
        trackAgg.set(id, { id, name, singer, source, seconds: tSec, plays, completed, skipped, firstDate: dateKey })
      }

      const mt = monthTrackAgg[mIdx].get(id)
      if (mt) mt.seconds += tSec
      else monthTrackAgg[mIdx].set(id, { id, name, singer, source, seconds: tSec })

      const artists = splitArtists(singer)
      const weight = artists.length ? tSec / artists.length : 0
      for (const artist of artists) {
        const aKey = artist.toLowerCase()
        const prevA = artistAgg.get(aKey)
        if (prevA) {
          prevA.seconds += weight
          prevA.plays += plays
          prevA.trackIds.add(id)
        } else {
          artistAgg.set(aKey, { name: artist, seconds: weight, plays, trackIds: new Set([id]) })
        }
        const ma = monthArtistAgg[mIdx].get(aKey)
        if (ma) ma.seconds += weight
        else monthArtistAgg[mIdx].set(aKey, { name: artist, seconds: weight })
      }
    }
    if (sec > accounted) {
      sourceSecondsMap.set('local', (sourceSecondsMap.get('local') ?? 0) + (sec - accounted))
    }
  }

  const hasData = totalSeconds > 0
  const sortedDates = sortedEntries.map(([d]) => d)
  const firstDate = sortedDates[0] || `${year}-01-01`
  const lastDate = sortedDates[sortedDates.length - 1] || firstDate
  const companionDays = sortedDates.length
    ? Math.max(1, Math.round((Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${firstDate}T00:00:00Z`)) / 86400000) + 1)
    : 0

  let longestStreak = 0
  let run = 0
  let lastTs = 0
  for (const d of sortedDates) {
    const ts = Date.parse(`${d}T00:00:00Z`)
    run = ts - lastTs === 86400000 ? run + 1 : 1
    if (run > longestStreak) longestStreak = run
    lastTs = ts
  }

  const topTracks: AnnualTrackItem[] = [...trackAgg.values()]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 15)
    .map((item) => ({
      id: item.id,
      key: `${item.source}:${item.id}`,
      name: item.name,
      singer: item.singer,
      source: item.source,
      seconds: Math.round(item.seconds),
      plays: Math.max(1, item.plays),
      completed: item.completed,
      skipped: item.skipped,
      cover: resolveCover(item.id, item.source, item.singer),
      firstDate: item.firstDate,
      share: totalSeconds > 0 ? item.seconds / totalSeconds : 0,
    }))

  const artistBestTrack = new Map<string, { name: string; cover: string; seconds: number }>()
  for (const t of topTracks) {
    for (const artist of splitArtists(t.singer)) {
      const lk = artist.toLowerCase()
      const prev = artistBestTrack.get(lk)
      if (!prev || t.seconds > prev.seconds) {
        artistBestTrack.set(lk, { name: t.name, cover: t.cover, seconds: t.seconds })
      }
    }
  }

  const topArtists: AnnualArtistItem[] = [...artistAgg.values()]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 10)
    .map((item) => {
      const lk = item.name.toLowerCase()
      const best = artistBestTrack.get(lk)
      return {
        name: item.name,
        seconds: Math.round(item.seconds),
        plays: Math.max(1, item.plays),
        trackCount: item.trackIds.size,
        share: totalSeconds > 0 ? item.seconds / totalSeconds : 0,
        cover: coverByArtist.get(lk) || best?.cover || '',
        topTrackName: best?.name || '',
      }
    })

  let peakMonth = 1
  let peakMonthSec = -1
  let emptyMonths = 0
  const months: AnnualMonthEntry[] = Array.from({ length: 12 }, (_, idx) => {
    const sec = monthSeconds[idx]
    if (sec <= 0) emptyMonths++
    if (sec > peakMonthSec) {
      peakMonthSec = sec
      peakMonth = idx + 1
    }
    const mt = [...monthTrackAgg[idx].values()].sort((a, b) => b.seconds - a.seconds)[0]
    const ma = [...monthArtistAgg[idx].values()].sort((a, b) => b.seconds - a.seconds)[0]
    return {
      month: idx + 1,
      seconds: Math.round(sec),
      activeDays: monthActiveDays[idx],
      topArtist: ma?.name || mt?.singer || '',
      topTrackName: mt?.name || '',
      cover: mt ? resolveCover(mt.id, mt.source, mt.singer) : (ma ? coverByArtist.get(ma.name.toLowerCase()) ?? '' : ''),
    }
  })

  const seasons: AnnualSeasonEntry[] = (['spring', 'summer', 'autumn', 'winter'] as SeasonKey[]).map((key) => {
    const meta = SEASON_META[key]
    let sec = 0
    const sTrackMap = new Map<string, { name: string; singer: string; id: string; source: string; seconds: number }>()
    for (const m of meta.months) {
      sec += monthSeconds[m - 1]
      for (const [id, item] of monthTrackAgg[m - 1].entries()) {
        const prev = sTrackMap.get(id)
        if (prev) prev.seconds += item.seconds
        else sTrackMap.set(id, { ...item })
      }
    }
    const best = [...sTrackMap.values()].sort((a, b) => b.seconds - a.seconds)[0]
    return {
      key,
      label: meta.label,
      keyword: meta.keyword,
      quote: meta.quote,
      seconds: Math.round(sec),
      percent: 0,
      topTrackName: best?.name || topTracks[0]?.name || '',
      topArtist: best?.singer || topTracks[0]?.singer || '',
      cover: best ? resolveCover(best.id, best.source, best.singer) : topTracks[0]?.cover || '',
    }
  })
  const seasonTotal = seasons.reduce((s, x) => s + x.seconds, 0)
  for (const s of seasons) s.percent = seasonTotal > 0 ? Math.round((s.seconds / seasonTotal) * 100) : 0
  const dominantSeason = [...seasons].sort((a, b) => b.seconds - a.seconds)[0] ?? seasons[2]

  const peakHourSec = Math.max(0, ...hours)
  const peakHour = peakHourSec > 0 ? hours.indexOf(peakHourSec) : 21
  const peakHourRange = peakHourSec > 0 ? `${pad2(peakHour)}:00 – ${pad2((peakHour + 2) % 24)}:00` : '20:00 – 22:00'
  const peakPeriod = describePeakPeriod(peakHour)

  const lateNightSeconds = [0, 1, 2, 3, 4, 23].reduce((s, h) => s + (hours[h] ?? 0), 0)
  const lateNightHighlight = hasData
    ? {
        hasLateNight: bestLateHourSec > 0,
        hour: bestLateHour >= 0 ? bestLateHour : peakHour,
        hourLabel: bestLateHourSec > 0 ? `${pad2(bestLateHour)}:00 左右` : `${pad2(peakHour)}:00`,
        seconds: Math.round(bestLateHourSec > 0 ? lateNightSeconds : (busiestDay?.seconds ?? totalSeconds)),
        trackName: bestLateTrack?.name || topTracks[0]?.name || '',
        singer: bestLateTrack?.singer || topTracks[0]?.singer || '',
        cover: bestLateTrack
          ? resolveCover(bestLateTrack.id, bestLateTrack.source, bestLateTrack.singer)
          : topTracks[0]?.cover || '',
        dateLabel: (bestLateDay || busiestDay?.date || lastDate).replace(/-/g, '.'),
      }
    : null

  const sourceTrackBest = new Map<string, { name: string; count: number; seconds: number }>()
  for (const t of trackAgg.values()) {
    const prev = sourceTrackBest.get(t.source)
    if (!prev) sourceTrackBest.set(t.source, { name: t.name, count: 1, seconds: t.seconds })
    else {
      prev.count++
      if (t.seconds > prev.seconds) {
        prev.name = t.name
        prev.seconds = t.seconds
      }
    }
  }
  const srcTotal = [...sourceSecondsMap.values()].reduce((s, v) => s + v, 0)
  const sources: AnnualSourceItem[] = [...sourceSecondsMap.entries()]
    .filter(([, sec]) => sec > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([source, sec]) => ({
      source,
      label: SOURCE_LABELS[source] || source,
      seconds: Math.round(sec),
      percent: srcTotal > 0 ? Math.max(1, Math.round((sec / srcTotal) * 100)) : 0,
      trackCount: sourceTrackBest.get(source)?.count ?? 1,
      topTrackName: sourceTrackBest.get(source)?.name || topTracks[0]?.name || '',
    }))

  const completionRate = totalPlays > 0 ? Math.min(1, totalCompleted / totalPlays) : 0
  const keywords = extractAnnualKeywords(topTracks)
  const summaryComment =
    sortedDates.length >= 180
      ? '音乐早已成为你生活里最温柔的底色'
      : sortedDates.length >= 60
        ? '这一年，你用旋律认真记录下许多高光瞬间'
        : sortedDates.length >= 10
          ? '听歌这件事，你主打一个兴之所至'
          : '虽然相遇不长，每一首歌都值得珍藏'

  const personality = computePersonality({
    uniqueTracks: trackAgg.size,
    uniqueArtists: artistAgg.size,
    longestStreak,
    peakHour,
    topTrackShare: topTracks[0]?.share ?? 0.2,
    completionRate,
    sourceCount: sources.length,
    dominantSeason: dominantSeason.key,
  })

  const achievements: AnnualAchievement[] = []
  if (topTracks[0] && (topTracks[0].plays >= 3 || topTracks[0].seconds >= 600)) {
    achievements.push({
      id: 'loop_master',
      title: '单曲循环大师',
      subtitle: `偏爱《${topTracks[0].name}》，好歌值得一遍又一遍`,
      metric: `循环 ${topTracks[0].plays} 遍`,
      accent: '#E8A838',
    })
  }
  if (lateNightSeconds >= 300) {
    achievements.push({
      id: 'night_guardian',
      title: '深夜电台守护者',
      subtitle: '在星河沉睡的深夜里，用音乐温柔安放自己',
      metric: `深夜陪伴 ${Math.max(1, Math.round(lateNightSeconds / 60))} 分钟`,
      accent: '#7C6BFF',
    })
  }
  if (longestStreak >= 3) {
    achievements.push({
      id: 'streak_keeper',
      title: '日日相伴打卡王',
      subtitle: '音乐早已融进你的日常呼吸，成为最稳的陪伴',
      metric: `最长连续 ${longestStreak} 天`,
      accent: '#EC4899',
    })
  }
  if (sources.length >= 2 || artistAgg.size >= 8) {
    achievements.push({
      id: 'cross_explorer',
      title: '跨界寻音漫游家',
      subtitle: '不被单一歌单束缚，自由穿梭于多元声音世界',
      metric: `${artistAgg.size} 位歌手 · ${Math.max(1, sources.length)} 个音源`,
      accent: '#0EA5E9',
    })
  }
  if (seasons.filter((s) => s.seconds > 0).length >= 3) {
    achievements.push({
      id: 'four_seasons',
      title: '四季同行旅人',
      subtitle: '从新绿到飞雪，耳机里的声音陪你走过整年风景',
      metric: `点亮 ${seasons.filter((s) => s.seconds > 0).length} 个季节`,
      accent: '#F97316',
    })
  }
  if (!achievements.length) {
    achievements.push({
      id: 'first_spark',
      title: '初遇声浪收藏家',
      subtitle: topArtists[0]
        ? `与 ${topArtists[0].name} 的旋律开启了今年的音乐故事`
        : '按下的每一次播放，都在为今年写下序章',
      metric: `${Math.max(1, sortedDates.length)} 天 · ${formatAnnualHours(totalSeconds)} 小时`,
      accent: '#E8A838',
    })
  }

  const collageCovers = [
    ...new Set([...topTracks.map((t) => t.cover), ...topArtists.map((a) => a.cover)].filter(Boolean)),
  ].slice(0, 18)

  return {
    year,
    hasData,
    firstDate,
    lastDate,
    companionDays,
    totalSeconds: Math.round(totalSeconds),
    totalMinutes: Math.round(totalSeconds / 60),
    totalHoursText: formatAnnualHours(totalSeconds),
    activeDays: sortedDates.length,
    longestStreak,
    uniqueTracks: trackAgg.size,
    uniqueArtists: artistAgg.size,
    totalPlays,
    completionRate,
    summaryComment,
    busiestDay,
    lateNightHighlight,
    peakHour,
    peakHourRange,
    peakPeriodName: peakPeriod.name,
    peakPeriodQuote: peakPeriod.quote,
    hours,
    peakMonth,
    emptyMonths,
    months,
    heatmapByMonth: buildHeatmap(year, daySecondsMap),
    seasons,
    dominantSeason,
    topTracks,
    topArtists,
    keywords,
    sources,
    achievements: achievements.slice(0, 4),
    personality,
    collageCovers,
  }
}
