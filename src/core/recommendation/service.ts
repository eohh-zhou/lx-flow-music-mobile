import musicSdk from '@/utils/musicSdk'
import { toNewMusicInfo } from '@/utils'
import { LIST_IDS } from '@/config/constant'
import listState from '@/store/list/state'
import { getListMusics } from '@/utils/listManage'
import { getListeningStats } from '@/core/player/listeningStats'
import { getPlayHistory } from '@/utils/data'
import {
  buildMobileProfile,
  buildSearchPlan,
  scoreAndSelectRecommendations,
  type RecommendationBatch,
  type RecommendationCandidate,
  type RecommendationSource,
  type RecommendationVariety,
  type TrackSeed,
} from './algorithm'
import { getBlockedSignatures, type AiRecommendationConfig } from './store'

const SOURCE_LABELS: Record<RecommendationSource, string> = {
  wy: '网易云',
  tx: 'QQ音乐',
  bili: 'B站音乐',
}

export async function collectProfileInputs(selectedPlaylistIds: string[]) {
  const allListIds = new Set<string>([
    LIST_IDS.DEFAULT,
    LIST_IDS.LOVE,
    ...listState.userList.map((u) => u.id),
  ])

  const listsMap = new Map<string, LX.Music.MusicInfo[]>()
  await Promise.all(
    Array.from(allListIds).map(async (id) => {
      try {
        const tracks = await getListMusics(id)
        listsMap.set(id, tracks)
      } catch {
        listsMap.set(id, [])
      }
    })
  )

  const allOwnedTracks: TrackSeed[] = []
  for (const tracks of listsMap.values()) {
    for (const t of tracks) {
      allOwnedTracks.push({
        id: t.id,
        name: t.name,
        singer: t.singer,
        albumName: t.meta?.albumName,
        interval: t.interval,
        source: t.source,
      })
    }
  }

  const refIds = selectedPlaylistIds.length ? selectedPlaylistIds : Array.from(allListIds)
  const referenceTracks: TrackSeed[] = []
  for (const id of refIds) {
    const tracks = listsMap.get(id) || []
    for (const t of tracks) {
      referenceTracks.push({
        id: t.id,
        name: t.name,
        singer: t.singer,
        albumName: t.meta?.albumName,
        interval: t.interval,
        source: t.source,
      })
    }
  }

  const rawHistory = (await getPlayHistory().catch(() => [])) || []
  const playHistory: TrackSeed[] = rawHistory
    .map((entry: any) => {
      const info = entry?.musicInfo ?? entry
      if (!info?.name) return null
      return {
        id: info.id || '',
        name: info.name,
        singer: info.singer || '',
        albumName: info.meta?.albumName,
        interval: info.interval,
        source: info.source,
      }
    })
    .filter(Boolean) as TrackSeed[]

  const listeningLedger = getListeningStats()
  return buildMobileProfile({
    referenceTracks,
    allOwnedTracks,
    listeningLedger,
    playHistory,
  })
}

async function searchAcrossSources(
  keyword: string,
  sources: RecommendationSource[],
  limitPerSource = 10
): Promise<LX.Music.MusicInfoOnline[]> {
  const activeSources = sources.length ? sources : (['wy', 'tx'] as RecommendationSource[])
  const settled = await Promise.all(
    activeSources.map(async (src) => {
      const sdk = (musicSdk as any)[src]
      if (!sdk?.musicSearch?.search) return []
      try {
        const res = await sdk.musicSearch.search(keyword, 1, limitPerSource)
        const list = Array.isArray(res?.list) ? res.list : []
        return list.map((item: any) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
      } catch {
        return []
      }
    })
  )
  return settled.flat()
}

export async function generateLxRecommendations(options: {
  sources: RecommendationSource[]
  variety: RecommendationVariety
  avoidRecent: boolean
  selectedPlaylistIds: string[]
  customHint?: string
  targetCount?: number
}): Promise<RecommendationBatch> {
  const profile = await collectProfileInputs(options.selectedPlaylistIds)
  const plans = buildSearchPlan(profile, options.variety, options.customHint)
  const candidates: RecommendationCandidate[] = []

  const results = await Promise.all(
    plans.map(async (plan) => {
      const tracks = await searchAcrossSources(plan.keyword, options.sources, 10)
      return { plan, tracks }
    })
  )

  for (const { plan, tracks } of results) {
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]
      const srcLabel = SOURCE_LABELS[t.source as RecommendationSource] || t.source.toUpperCase()
      candidates.push({
        musicInfo: t,
        reason: `${plan.reason} · ${srcLabel}`,
        queryLabel: plan.label,
        baseScore: plan.weight * (1 - i * 0.025),
      })
    }
  }

  const blocked = getBlockedSignatures()
  const { items, pool } = scoreAndSelectRecommendations({
    candidates,
    profile,
    blockedSignatures: blocked,
    avoidRecent: options.avoidRecent,
    variety: options.variety,
    targetCount: options.targetCount ?? 24,
    poolSize: 48,
  })

  return {
    items,
    pool,
    updatedAt: Date.now(),
    profileSummary: profile.summary,
  }
}

const normalizeEndpoint = (baseUrl: string): string => {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed
  if (/\/v\d+$/i.test(trimmed)) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

async function requestChatCompletion(config: AiRecommendationConfig, messages: Array<{ role: string; content: string }>, timeoutMs = 28000): Promise<string> {
  const endpoint = normalizeEndpoint(config.baseUrl)
  if (!endpoint) throw new Error('请先填写 AI 接口地址（Base URL）')
  if (!config.apiKey.trim()) throw new Error('请先填写 API Key')
  if (!config.model.trim()) throw new Error('请先填写模型名称')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await global.fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        temperature: 0.7,
        messages,
      }),
      signal: controller.signal,
    })
    const text = await resp.text()
    if (!resp.ok) {
      throw new Error(`AI 服务返回 HTTP ${resp.status}: ${text.slice(0, 120)}`)
    }
    const json = JSON.parse(text)
    const content = json?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('AI 返回内容为空')
    }
    return content
  } finally {
    clearTimeout(timer)
  }
}

export async function testAiConnection(config: AiRecommendationConfig): Promise<string> {
  const reply = await requestChatCompletion(
    config,
    [
      { role: 'system', content: '你是一个音乐助手，请简短回复“连接成功”。' },
      { role: 'user', content: '测试连通性' },
    ],
    15000
  )
  return reply.trim().slice(0, 40)
}

const extractJsonObject = (raw: string): any => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const text = (fenced ? fenced[1] : raw).trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

export async function generateAiRecommendations(options: {
  config: AiRecommendationConfig
  prompt: string
  sources: RecommendationSource[]
  variety: RecommendationVariety
  avoidRecent: boolean
  selectedPlaylistIds: string[]
  targetCount?: number
}): Promise<RecommendationBatch> {
  const profile = await collectProfileInputs(options.selectedPlaylistIds)
  const artistsHint = profile.topArtists.slice(0, 8).map((a) => a.name).join('、') || '暂无明确偏好'
  const seedsHint = profile.seedTracks
    .slice(0, 8)
    .map((t) => `${t.name} - ${t.singer}`)
    .join('；') || '无'

  const userPrompt = options.prompt.trim() || '根据我的听歌习惯推荐耐听且有惊喜感的音乐'
  const content = await requestChatCompletion(options.config, [
    {
      role: 'system',
      content:
        '你是专业音乐策展人。严格输出 JSON 对象，格式为 {"summary":"一句话品味总结","picks":[{"title":"歌名","artist":"歌手","reason":"20字内中文推荐理由"}]}。给出 18 首真实存在、可被华语/欧美/日韩流媒体搜索到的优质单曲，不要包含用户已有的代表曲。',
    },
    {
      role: 'user',
      content: `用户偏好描述：${userPrompt}\n探索程度：${options.variety}\n常听歌手：${artistsHint}\n常听代表曲：${seedsHint}`,
    },
  ])

  const parsed = extractJsonObject(content)
  const picks: Array<{ title: string; artist: string; reason: string }> = Array.isArray(parsed?.picks)
    ? parsed.picks
        .filter((p: any) => p && typeof p.title === 'string' && p.title.trim())
        .slice(0, 22)
    : []

  if (!picks.length) {
    throw new Error('AI 未返回可解析的推荐曲目，请调整模型或重试')
  }

  // 分批解析真实可播放音源，避免并发峰值过高
  const candidates: RecommendationCandidate[] = []
  const batchSize = 5
  for (let i = 0; i < picks.length; i += batchSize) {
    const slice = picks.slice(i, i + batchSize)
    const batchResults = await Promise.all(
      slice.map(async (pick, idx) => {
        const query = `${pick.title} ${pick.artist || ''}`.trim()
        const found = await searchAcrossSources(query, options.sources, 3)
        return { pick, found, rank: i + idx }
      })
    )
    for (const { pick, found, rank } of batchResults) {
      for (let j = 0; j < Math.min(2, found.length); j++) {
        candidates.push({
          musicInfo: found[j],
          reason: pick.reason?.trim() || `AI 推荐 · ${pick.artist || ''}`.trim(),
          queryLabel: `AI · ${pick.artist || pick.title}`,
          baseScore: 1.5 - rank * 0.03 - j * 0.2,
        })
      }
    }
  }

  const blocked = getBlockedSignatures()
  const { items, pool } = scoreAndSelectRecommendations({
    candidates,
    profile,
    blockedSignatures: blocked,
    avoidRecent: options.avoidRecent,
    variety: options.variety,
    targetCount: options.targetCount ?? 20,
    poolSize: 30,
  })

  return {
    items,
    pool,
    updatedAt: Date.now(),
    profileSummary: String(parsed?.summary || '').trim() || `AI 根据「${userPrompt.slice(0, 24)}」为你策展`,
  }
}
