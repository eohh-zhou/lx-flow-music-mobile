/**
 * Pure TypeScript NetEase Cloud Music audio fingerprint (AFP) generator & matcher.
 * Implements the public `hyai_1.2.0_client_1.0.0` spectrogram peak format + zlib + AES-128-ECB
 * targeting `https://interface.music.163.com/api/music/audio/match` with zero WASM dependency.
 */
import CryptoJS from 'crypto-js'
import pako from 'pako'
import { httpFetch } from '@/utils/request'
import { downsample16kTo8kFloat32, preprocessPcm16k, Radix2FFT } from './fft'
import type { RecognizedTrack } from './types'

const SAMPLE_RATE_HZ = 8000
const FFT_LENGTH = 2048
const HOP_LENGTH = 160
const BIN_START = 25
const BIN_END = 1023
const NUM_BINS = BIN_END - BIN_START + 1 // 999
const LOG_EPS = 1.119209287026024e-6
const FILTER_F = 10
const FILTER_T = 5
const RIVAL_F = 30
const RIVAL_T = 8
const FP_VERSION = 'hyai_1.2.0_client_1.0.0'
const AES_KEY_STR = '4B97221F27F02907'

const VALID_DURATION_BUCKETS = [2, 3, 4, 6, 9, 12, 15]
const MAX_NETEASE_SECONDS = 16

const fft2048 = new Radix2FFT(FFT_LENGTH)

const HAMMING_WINDOW = (() => {
  const win = new Float32Array(FFT_LENGTH)
  for (let n = 0; n < FFT_LENGTH; n++) {
    win[n] = 0.54 - 0.46 * Math.cos((2 * Math.PI * n) / (FFT_LENGTH - 1))
  }
  return win
})()

export interface NetEasePeak {
  bin: number
  frame: number
  level: number
}

export interface NetEaseFingerprint {
  audioFP: string
  duration: number
  actualDuration: number
  peakCount: number
}

/**
 * Adapt audio duration to NetEase's server-accepted duration buckets
 * (`floor(duration)` in {2,3,4,6,9,12,15}, fingerprint duration within +/-1s of form value).
 */
export const adaptNetEaseClip = (
  samples8k: Float32Array
): { clip: Float32Array; formDuration: number; actualDuration: number } => {
  const maxSamples = MAX_NETEASE_SECONDS * SAMPLE_RATE_HZ
  let working = samples8k.length > maxSamples ? samples8k.subarray(samples8k.length - maxSamples) : samples8k
  const rawSeconds = working.length / SAMPLE_RATE_HZ

  if (rawSeconds < 1.5) {
    return { clip: new Float32Array(0), formDuration: 0, actualDuration: rawSeconds }
  }

  // 1. Check if any valid bucket is already within +/- 1s
  let bestBucket = -1
  let bestDist = Infinity
  for (const bucket of VALID_DURATION_BUCKETS) {
    const dist = Math.abs(rawSeconds - bucket)
    if (dist <= 1.0 && (dist < bestDist || (dist === bestDist && bucket > bestBucket))) {
      bestDist = dist
      bestBucket = bucket
    }
  }
  if (bestBucket > 0) {
    return { clip: working, formDuration: bestBucket, actualDuration: rawSeconds }
  }

  // 2. Otherwise pad with minimal silence to reach the lower edge (bucket - 1s) of the next bucket
  let targetBucket = 15
  let targetSeconds = 15
  for (const bucket of VALID_DURATION_BUCKETS) {
    const lowerEdge = bucket - 1
    if (lowerEdge >= rawSeconds) {
      targetBucket = bucket
      targetSeconds = lowerEdge
      break
    }
  }
  const targetLen = Math.max(working.length, Math.ceil(targetSeconds * SAMPLE_RATE_HZ))
  const padded = new Float32Array(targetLen)
  padded.set(working, 0)
  return {
    clip: padded,
    formDuration: targetBucket,
    actualDuration: padded.length / SAMPLE_RATE_HZ,
  }
}

/**
 * Extract NetEase AFP spectral peaks from 8 kHz Float32 mono audio.
 */
export const extractNetEasePeaks = (samples8k: Float32Array): NetEasePeak[] => {
  if (samples8k.length < FFT_LENGTH) return []
  const numFrames = Math.floor((samples8k.length - FFT_LENGTH) / HOP_LENGTH) + 1
  if (numFrames <= 0) return []

  // Bin-major matrix: matrix[b * numFrames + f], b in [0, 998] corresponding to FFT bin [25..1023]
  const matrix = new Float32Array(NUM_BINS * numFrames)
  const windowed = new Float32Array(FFT_LENGTH)
  const fftReal = new Float32Array(FFT_LENGTH)
  const fftImag = new Float32Array(FFT_LENGTH)

  let sumAll = 0
  for (let f = 0; f < numFrames; f++) {
    const offset = f * HOP_LENGTH
    for (let i = 0; i < FFT_LENGTH; i++) {
      windowed[i] = samples8k[offset + i] * HAMMING_WINDOW[i]
    }
    fft2048.realForward(windowed, fftReal, fftImag)

    for (let b = 0; b < NUM_BINS; b++) {
      const bin = BIN_START + b
      const re = fftReal[bin]
      const im = fftImag[bin]
      const power = re * re + im * im
      // Match official afp.wasm: take sqrt FIRST, then clamp magnitude >= LOG_EPS, then log
      const mag = Math.sqrt(power)
      const val = Math.log(mag > LOG_EPS ? mag : LOG_EPS)
      matrix[b * numFrames + f] = val
      sumAll += val
    }
  }

  // Subtract global mean
  const meanAll = Math.fround(sumAll / (NUM_BINS * numFrames))
  for (let i = 0; i < matrix.length; i++) {
    matrix[i] -= meanAll
  }

  // 2D prefix sum for O(1) neighborhood mean queries
  const stride = numFrames + 1
  const prefix = new Float64Array((NUM_BINS + 1) * stride)
  for (let b = 0; b < NUM_BINS; b++) {
    const rowOff = b * numFrames
    const pRow = (b + 1) * stride
    const pPrev = b * stride
    let rowSum = 0
    for (let f = 0; f < numFrames; f++) {
      rowSum += matrix[rowOff + f]
      prefix[pRow + f + 1] = prefix[pPrev + f + 1] + rowSum
    }
  }

  const rectMean = (b0: number, b1: number, f0: number, f1: number): number => {
    const rb0 = b0 < 0 ? 0 : b0
    const rb1 = b1 >= NUM_BINS ? NUM_BINS - 1 : b1
    const rf0 = f0 < 0 ? 0 : f0
    const rf1 = f1 >= numFrames ? numFrames - 1 : f1
    const area = (rb1 - rb0 + 1) * (rf1 - rf0 + 1)
    if (area <= 0) return 0
    const total =
      prefix[(rb1 + 1) * stride + (rf1 + 1)] -
      prefix[rb0 * stride + (rf1 + 1)] -
      prefix[(rb1 + 1) * stride + rf0] +
      prefix[rb0 * stride + rf0]
    return total / area
  }

  // Step 4 & 5: 3x3 local maximum scan (including borders, exact afp.wasm behavior) + interference filter
  const candidates: Array<{ b: number; f: number; val: number }> = []
  for (let b = 0; b < NUM_BINS; b++) {
    const b0 = b > 0 ? b - 1 : 0
    const b1 = b + 2 <= NUM_BINS ? b + 2 : NUM_BINS
    const rowCurr = b * numFrames
    let f = 0
    while (f < numFrames) {
      const v = matrix[rowCurr + f]
      const f0 = f > 0 ? f - 1 : 0
      const f1 = f + 2 <= numFrames ? f + 2 : numFrames

      let hasGreater = false
      for (let bb = b0; bb < b1 && !hasGreater; bb++) {
        const rOff = bb * numFrames
        for (let ff = f0; ff < f1; ff++) {
          if (matrix[rOff + ff] > v) {
            hasGreater = true
            break
          }
        }
      }

      if (!hasGreater) {
        if (v > 0) {
          const localMean = rectMean(b - FILTER_F, b + FILTER_F, f - FILTER_T, f + FILTER_T)
          if (localMean > 2 || v - localMean > 1) {
            candidates.push({ b, f, val: v })
          }
        }
        f += 2
      } else {
        f += 1
      }
    }
  }

  // Step 6: Rival suppression (+/- 30 bins, +/- 8 frames)
  const peaks: NetEasePeak[] = []
  for (let i = 0; i < candidates.length; i++) {
    const { b, f, val } = candidates[i]
    const b0 = b - RIVAL_F < 0 ? 0 : b - RIVAL_F
    const b1 = b + RIVAL_F >= NUM_BINS ? NUM_BINS - 1 : b + RIVAL_F
    const f0 = f - RIVAL_T < 0 ? 0 : f - RIVAL_T
    const f1 = f + RIVAL_T >= numFrames ? numFrames - 1 : f + RIVAL_T

    let suppressed = false
    for (let rb = b0; rb <= b1 && !suppressed; rb++) {
      const rOff = rb * numFrames
      for (let rf = f0; rf <= f1; rf++) {
        if (matrix[rOff + rf] > val) {
          suppressed = true
          break
        }
      }
    }
    if (!suppressed) {
      peaks.push({
        bin: b + BIN_START,
        frame: f,
        level: val,
      })
    }
  }

  // Step 7: Sort by (frame, bin)
  peaks.sort((a, b) => (a.frame !== b.frame ? a.frame - b.frame : a.bin - b.bin))
  return peaks
}

const serializePlaintext = (peaks: NetEasePeak[], duration: number): Uint8Array => {
  const verBytes = Buffer.from(FP_VERSION, 'ascii') // 23 bytes
  const fpverTag = Buffer.from('FPVER', 'ascii') // 5 bytes
  const peakTag = Buffer.from('Peak', 'ascii') // 4 bytes
  const totalSize =
    4 + verBytes.length + 12 + fpverTag.length + 4 + verBytes.length + peakTag.length + 4 + peaks.length * 12

  const buf = Buffer.alloc(totalSize)
  let off = 0
  buf.writeUInt32LE(verBytes.length, off)
  off += 4
  verBytes.copy(buf, off)
  off += verBytes.length

  buf.writeUInt32LE(0, off)
  off += 4
  buf.writeFloatLE(0, off)
  off += 4
  buf.writeFloatLE(duration, off)
  off += 4

  fpverTag.copy(buf, off)
  off += fpverTag.length
  buf.writeUInt32LE(verBytes.length, off)
  off += 4
  verBytes.copy(buf, off)
  off += verBytes.length

  peakTag.copy(buf, off)
  off += peakTag.length
  buf.writeUInt32LE(peaks.length, off)
  off += 4

  for (let i = 0; i < peaks.length; i++) {
    const p = peaks[i]
    buf.writeInt32LE(p.bin, off)
    off += 4
    buf.writeInt32LE(p.frame, off)
    off += 4
    buf.writeFloatLE(p.level, off)
    off += 4
  }

  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

const uint8ArrayToWordArray = (bytes: Uint8Array): CryptoJS.lib.WordArray => {
  const words: number[] = []
  for (let i = 0; i < bytes.length; i++) {
    words[i >>> 2] = (words[i >>> 2] || 0) | (bytes[i] << (24 - (i % 4) * 8))
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length)
}

/**
 * Build encrypted base64 `audioFP` payload for NetEase Cloud Music audio match API.
 */
export const buildNetEaseFingerprint = (samples16k: Int16Array): NetEaseFingerprint => {
  const normalized = preprocessPcm16k(samples16k)
  const samples8k = downsample16kTo8kFloat32(normalized)
  const { clip, formDuration, actualDuration } = adaptNetEaseClip(samples8k)
  if (!clip.length || formDuration <= 0) {
    return { audioFP: '', duration: 0, actualDuration, peakCount: 0 }
  }

  const peaks = extractNetEasePeaks(clip)
  if (!peaks.length) {
    return { audioFP: '', duration: formDuration, actualDuration, peakCount: 0 }
  }

  const plaintext = serializePlaintext(peaks, actualDuration)
  const compressed = pako.deflate(plaintext, { level: 6 })
  const wordArray = uint8ArrayToWordArray(compressed)
  const key = CryptoJS.enc.Utf8.parse(AES_KEY_STR)
  const encrypted = CryptoJS.AES.encrypt(wordArray, key, {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7,
  })
  const audioFP = encrypted.ciphertext.toString(CryptoJS.enc.Base64)

  return {
    audioFP,
    duration: formDuration,
    actualDuration,
    peakCount: peaks.length,
  }
}

const randomSessionId = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })

export const parseNetEaseMatchResponse = (raw: any): RecognizedTrack[] => {
  if (!raw || typeof raw !== 'object') return []
  const list = raw?.data?.result ?? raw?.result ?? []
  if (!Array.isArray(list) || !list.length) return []

  const results: RecognizedTrack[] = []
  const seen = new Set<string>()
  for (let i = 0; i < list.length; i++) {
    const entry = list[i]
    const song = entry?.song ?? entry
    if (!song || !song.name) continue
    const songId = song.id != null ? String(song.id) : ''
    const key = songId || `${song.name}_${i}`
    if (seen.has(key)) continue
    seen.add(key)

    const artists = Array.isArray(song.artists)
      ? song.artists
          .map((a: any) => a?.name)
          .filter(Boolean)
          .join(' / ')
      : Array.isArray(song.ar)
        ? song.ar
            .map((a: any) => a?.name)
            .filter(Boolean)
            .join(' / ')
        : ''
    const albumObj = song.album || song.al || {}
    const cover = String(albumObj.picUrl || albumObj.blurPicUrl || '').replace(/^http:\/\//i, 'https://')
    const startTimeMs = Number(entry?.startTime ?? 0)
    const durationMs = Number(song.duration ?? song.dt ?? 0) || undefined
    const rawOffsetSec =
      Number.isFinite(startTimeMs) && startTimeMs > 0 ? Math.round(startTimeMs / 1000) : undefined
    const offsetSeconds =
      rawOffsetSec != null && (!durationMs || rawOffsetSec < Math.ceil(durationMs / 1000))
        ? rawOffsetSec
        : undefined
    const score = Math.max(0.65, 0.96 - i * 0.04)

    results.push({
      id: `netease_${songId || key}`,
      title: String(song.name).trim(),
      artist: artists || '未知歌手',
      album: String(albumObj.name || '').trim(),
      cover,
      durationMs,
      offsetSeconds,
      engine: 'netease',
      score,
      wySongId: songId || undefined,
      recognizedAt: Date.now(),
    })
  }
  return results
}

export const recognizeWithNetEase = async (
  samples16k: Int16Array,
  timeout = 10000
): Promise<RecognizedTrack[]> => {
  const fp = buildNetEaseFingerprint(samples16k)
  if (!fp.audioFP || fp.peakCount < 4) return []

  const sessionId = randomSessionId()
  const form = {
    sessionId,
    algorithmCode: 'shazam_v2',
    duration: String(fp.duration),
    rawdata: fp.audioFP,
    times: '2',
    decrypt: '1',
  }

  const req = httpFetch('https://interface.music.163.com/api/music/audio/match', {
    method: 'post',
    timeout,
    credentials: 'omit',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      Origin: 'https://music.163.com',
      Referer: 'https://music.163.com/',
      // Explicit anonymous cookie prevents request.js from injecting an expired user wy_cookie
      cookie: 'os=android',
    },
    form,
  })

  const { statusCode, body } = await req.promise
  if (statusCode !== 200) {
    throw new Error(`网易云识曲服务返回 HTTP ${statusCode}`)
  }
  const parsed = typeof body === 'string' ? JSON.parse(body) : body
  if (Number(parsed?.code ?? 200) !== 200) {
    throw new Error(parsed?.message || `网易云识曲接口返回异常（code ${parsed?.code}）`)
  }
  return parseNetEaseMatchResponse(parsed)
}
