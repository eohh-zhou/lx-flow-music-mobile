export type RecognitionEngineId = 'netease' | 'shazam'
export type RecognitionEngineMode = 'dual' | 'netease' | 'shazam'

export interface RecognizedTrack {
  id: string
  title: string
  artist: string
  album: string
  cover: string
  releaseYear?: string
  durationMs?: number
  offsetSeconds?: number
  lyricSnippet?: string
  engine: RecognitionEngineId
  score: number
  wySongId?: string
  shazamKey?: string
  recognizedAt: number
}

export interface RecognitionHistoryItem extends RecognizedTrack {
  historyId: string
}

export interface EngineAttemptResult {
  engine: RecognitionEngineId
  tracks: RecognizedTrack[]
  error?: string
  elapsedMs: number
}

export interface RecognitionProgress {
  phase: 'idle' | 'listening' | 'matching' | 'success' | 'no_match' | 'error'
  stageIndex: number
  totalStages: number
  elapsedMs: number
  level: number
  statusText: string
  hintText: string
  activeEngines: RecognitionEngineId[]
  results: RecognizedTrack[]
  error?: string
}
