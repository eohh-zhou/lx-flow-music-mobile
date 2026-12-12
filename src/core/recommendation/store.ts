import { getData, removeData, saveData } from '@/plugins/storage'
import {
  dismissRecommendationItem,
  restoreDismissedItem,
  type DismissResult,
  type RankedRecommendation,
  type RecommendationBatch,
  type RecommendationSource,
  type RecommendationVariety,
} from './algorithm'

export type RecommendationMode = 'lx' | 'ai'

export interface AiRecommendationConfig {
  baseUrl: string
  apiKey: string
  model: string
  prompt: string
}

export interface RecommendationPreferences {
  sources: RecommendationSource[]
  variety: RecommendationVariety
  avoidRecent: boolean
  selectedPlaylistIds: string[]
  customHint: string
}

export interface RecommendationStoreState {
  lx: RecommendationBatch | null
  ai: RecommendationBatch | null
  blocked: Record<string, { name: string; singer: string; blockedAt: number }>
  prefs: RecommendationPreferences
  aiConfig: AiRecommendationConfig
  hydrated: boolean
}

const CACHE_KEY = '@flow_recommendations_v1'
const BLOCKED_KEY = '@flow_recommendations_blocked_v1'
const PREFS_KEY = '@flow_recommendations_prefs_v1'
const AI_CONFIG_KEY = '@flow_ai_config_v1'

const DEFAULT_PREFS: RecommendationPreferences = {
  sources: ['wy', 'tx'],
  variety: 'balanced',
  avoidRecent: true,
  selectedPlaylistIds: [],
  customHint: '',
}

const DEFAULT_AI_CONFIG: AiRecommendationConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  prompt: '',
}

const state: RecommendationStoreState = {
  lx: null,
  ai: null,
  blocked: {},
  prefs: { ...DEFAULT_PREFS },
  aiConfig: { ...DEFAULT_AI_CONFIG },
  hydrated: false,
}

const listeners = new Set<() => void>()
const notify = () => {
  for (const fn of listeners) fn()
}

let hydratePromise: Promise<void> | null = null

export const onRecommendationChange = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getRecommendationState = (): RecommendationStoreState => ({
  ...state,
  prefs: { ...state.prefs },
  aiConfig: { ...state.aiConfig },
})

export const getBlockedSignatures = (): Set<string> => new Set(Object.keys(state.blocked))

export const hydrateRecommendations = async () => {
  if (state.hydrated) return
  if (hydratePromise) return hydratePromise
  hydratePromise = (async () => {
    try {
      const [cache, blocked, prefs, aiConfig] = await Promise.all([
        getData<{ lx?: RecommendationBatch | null; ai?: RecommendationBatch | null }>(CACHE_KEY).catch(() => null),
        getData<RecommendationStoreState['blocked']>(BLOCKED_KEY).catch(() => null),
        getData<Partial<RecommendationPreferences>>(PREFS_KEY).catch(() => null),
        getData<Partial<AiRecommendationConfig>>(AI_CONFIG_KEY).catch(() => null),
      ])
      if (cache?.lx) state.lx = cache.lx
      if (cache?.ai) state.ai = cache.ai
      if (blocked && typeof blocked === 'object') state.blocked = blocked
      if (prefs && typeof prefs === 'object') state.prefs = { ...DEFAULT_PREFS, ...prefs }
      if (aiConfig && typeof aiConfig === 'object') state.aiConfig = { ...DEFAULT_AI_CONFIG, ...aiConfig }
    } finally {
      state.hydrated = true
      notify()
    }
  })()
  return hydratePromise
}

const persistCache = () => {
  void saveData(CACHE_KEY, { lx: state.lx, ai: state.ai }).catch(() => {})
}

export const saveRecommendationBatch = (mode: RecommendationMode, batch: RecommendationBatch) => {
  state[mode] = batch
  persistCache()
  notify()
}

export const updateRecommendationPrefs = (patch: Partial<RecommendationPreferences>) => {
  state.prefs = { ...state.prefs, ...patch }
  void saveData(PREFS_KEY, state.prefs).catch(() => {})
  notify()
}

export const updateAiConfig = (patch: Partial<AiRecommendationConfig>) => {
  state.aiConfig = { ...state.aiConfig, ...patch }
  void saveData(AI_CONFIG_KEY, state.aiConfig).catch(() => {})
  notify()
}

export const dismissRecommendation = (mode: RecommendationMode, id: string): DismissResult | null => {
  const batch = state[mode]
  if (!batch) return null
  const result = dismissRecommendationItem(batch.items, batch.pool, id)
  if (!result) return null
  state[mode] = {
    ...batch,
    items: result.items,
    pool: result.pool,
  }
  state.blocked[result.removed.signature] = {
    name: result.removed.musicInfo.name,
    singer: result.removed.musicInfo.singer,
    blockedAt: Date.now(),
  }
  persistCache()
  void saveData(BLOCKED_KEY, state.blocked).catch(() => {})
  notify()
  return result
}

export const undoDismissRecommendation = (mode: RecommendationMode, dismissed: DismissResult) => {
  const batch = state[mode]
  if (!batch) return
  const restored = restoreDismissedItem(batch.items, batch.pool, dismissed)
  state[mode] = {
    ...batch,
    items: restored.items,
    pool: restored.pool,
  }
  delete state.blocked[dismissed.removed.signature]
  persistCache()
  void saveData(BLOCKED_KEY, state.blocked).catch(() => {})
  notify()
}

export const clearBlockedRecommendations = async () => {
  state.blocked = {}
  await removeData(BLOCKED_KEY).catch(() => {})
  notify()
}

export const blockRecommendationSignature = (signature: string, name: string, singer: string) => {
  if (!signature) return
  state.blocked[signature] = {
    name,
    singer,
    blockedAt: Date.now(),
  }
  void saveData(BLOCKED_KEY, state.blocked).catch(() => {})
  notify()
}

export const clearRecommendationCache = async () => {
  state.lx = null
  state.ai = null
  await removeData(CACHE_KEY).catch(() => {})
  notify()
}

export const getRecommendationCacheUsage = async (): Promise<{ bytes: number; count: number }> => {
  await hydrateRecommendations()
  const count = (state.lx?.items.length ?? 0) + (state.ai?.items.length ?? 0)
  if (!state.lx && !state.ai) return { bytes: 0, count: 0 }
  try {
    const raw = JSON.stringify({ lx: state.lx, ai: state.ai })
    return { bytes: raw.length * 2, count }
  } catch {
    return { bytes: 0, count }
  }
}

export const getPreviewRecommendations = (limit = 5): RankedRecommendation[] => {
  const primary = state.lx?.items?.length ? state.lx.items : state.ai?.items ?? []
  return primary.slice(0, limit)
}
