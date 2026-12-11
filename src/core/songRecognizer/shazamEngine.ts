/**
 * Pure TypeScript Shazam audio fingerprint generator & Discovery v5 recognition client.
 * Algorithm specification follows the MIT-licensed shazamio-core fingerprint layout
 * (16 kHz mono Int16 PCM -> 2048-pt Hann FFT -> 4-band spectral peaks -> CRC32 binary URI).
 */
import { httpFetch } from '@/utils/request'
import { preprocessPcm16k, Radix2FFT } from './fft'
import type { RecognizedTrack } from './types'

const SAMPLE_RATE_HZ = 16000
const FRAME_LENGTH = 2048
const HOP_LENGTH = 128
const BIN_COUNT = FRAME_LENGTH / 2 + 1
const HISTORY_LENGTH = 256
const PEAK_LAG = 45
const REFERENCE_LAG = 48
const FIRST_PEAK_BIN = 10
const LAST_PEAK_BIN = 1014
const MIN_PEAK_POWER = 1 / 64
const FREQ_NEIGHBOURS = [2, 3, 6, 9]
const TIME_NEIGHBOURS = [4, 7, 14, 21, 28, 35, 42]
const SPREAD_BACK_LAGS = [1, 3, 6]
const MAX_SEGMENT_SAMPLES = 12 * SAMPLE_RATE_HZ

const DATA_URI_PREFIX = 'data:audio/vnd.shazam.sig;base64,'
const HEADER_MAGIC = 0xcafe2580
const HEADER_SECOND_MAGIC = 0x94119c00
const HEADER_FIXED_VALUE = 0x007c0000
const BODY_MAGIC = 0x40000000
const BAND_MARKER_BASE = 0x60030040
const FRAME_ESCAPE = 0xff

const fft2048 = new Radix2FFT(FRAME_LENGTH)

const HANN_WINDOW = (() => {
  const win = new Float32Array(FRAME_LENGTH)
  const period = FRAME_LENGTH + 1
  for (let i = 0; i < FRAME_LENGTH; i++) {
    const s = Math.sin((Math.PI * (i + 1)) / period)
    win[i] = s * s
  }
  return win
})()

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export const crc32 = (bytes: Uint8Array, start = 0): number => {
  let c = 0xffffffff
  for (let i = start; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export interface ShazamPeak {
  frame: number
  magnitude: number
  refinedBin: number
}

export interface ShazamFingerprint {
  sampleRateHz: number
  sampleCount: number
  durationMs: number
  peakCount: number
  uri: string
  binary: Uint8Array
}

const bandForFrequencyHz = (freqHz: number): number => {
  if (freqHz >= 250 && freqHz <= 519) return 0
  if (freqHz >= 520 && freqHz <= 1449) return 1
  if (freqHz >= 1450 && freqHz <= 3499) return 2
  if (freqHz >= 3500 && freqHz <= 5500) return 3
  return -1
}

const logMagnitude = (power: number): number =>
  Math.max(Math.log(power), 1 / 64) * 1477.3 + 6144.0

const refineBin = (bin: number, below: number, peak: number, above: number): number => {
  const curvature = peak * 2.0 - below - above
  if (Math.abs(curvature) < 1e-6) return (bin * 64) & 0xffff
  const offset = Math.trunc(((above - below) * 32.0) / curvature)
  return Math.max(0, Math.min(0xffff, bin * 64 + offset))
}

const encodePeaks = (peaks: ShazamPeak[]): number[] => {
  const out: number[] = []
  let prevFrame = 0
  for (const peak of peaks) {
    let delta = peak.frame - prevFrame
    if (delta < 0) delta = 0
    if (delta >= FRAME_ESCAPE) {
      out.push(FRAME_ESCAPE)
      out.push(
        peak.frame & 0xff,
        (peak.frame >>> 8) & 0xff,
        (peak.frame >>> 16) & 0xff,
        (peak.frame >>> 24) & 0xff
      )
      delta = 0
    }
    out.push(delta & 0xff)
    out.push(peak.magnitude & 0xff, (peak.magnitude >>> 8) & 0xff)
    out.push(peak.refinedBin & 0xff, (peak.refinedBin >>> 8) & 0xff)
    prevFrame = peak.frame
  }
  return out
}

const writeU32LE = (target: Uint8Array, offset: number, value: number) => {
  target[offset] = value & 0xff
  target[offset + 1] = (value >>> 8) & 0xff
  target[offset + 2] = (value >>> 16) & 0xff
  target[offset + 3] = (value >>> 24) & 0xff
}

/**
 * Generate a Shazam Discovery v5 signature URI from 16 kHz mono Int16 PCM samples.
 */
export const buildShazamFingerprint = (rawSamples: Int16Array): ShazamFingerprint => {
  let samples = preprocessPcm16k(rawSamples)
  if (samples.length > MAX_SEGMENT_SAMPLES) {
    const start = samples.length - MAX_SEGMENT_SAMPLES
    samples = samples.subarray(start)
  }

  const powerHistory: Float32Array[] = Array.from({ length: HISTORY_LENGTH }, () => new Float32Array(BIN_COUNT))
  const spreadHistory: Float32Array[] = Array.from({ length: HISTORY_LENGTH }, () => new Float32Array(BIN_COUNT))
  const sampleRing = new Int16Array(FRAME_LENGTH)
  const windowed = new Float32Array(FRAME_LENGTH)
  const fftReal = new Float32Array(FRAME_LENGTH)
  const fftImag = new Float32Array(FRAME_LENGTH)
  const curPower = new Float32Array(BIN_COUNT)
  const curSpread = new Float32Array(BIN_COUNT)

  const peaksByBand: ShazamPeak[][] = [[], [], [], []]
  let historyCount = 0

  const slotAtLag = (lag: number): number =>
    (historyCount + HISTORY_LENGTH - 1 - lag) & (HISTORY_LENGTH - 1)

  const hopCount = Math.floor(samples.length / HOP_LENGTH)
  for (let h = 0; h < hopCount; h++) {
    // Shift sample buffer left by HOP_LENGTH and copy next hop
    sampleRing.copyWithin(0, HOP_LENGTH)
    sampleRing.set(samples.subarray(h * HOP_LENGTH, (h + 1) * HOP_LENGTH), FRAME_LENGTH - HOP_LENGTH)

    for (let i = 0; i < FRAME_LENGTH; i++) {
      windowed[i] = sampleRing[i] * HANN_WINDOW[i]
    }
    fft2048.realForward(windowed, fftReal, fftImag)

    for (let b = 0; b < BIN_COUNT; b++) {
      const re = fftReal[b]
      const im = fftImag[b]
      const p = (re * re + im * im) / 131072.0
      curPower[b] = p > 1e-10 ? p : 1e-10
    }

    // 3-bin horizontal max spread
    for (let b = 0; b < BIN_COUNT - 2; b++) {
      const a = curPower[b]
      const m = curPower[b + 1]
      const c = curPower[b + 2]
      curSpread[b] = a > m ? (a > c ? a : c) : m > c ? m : c
    }
    curSpread[BIN_COUNT - 2] = curPower[BIN_COUNT - 2]
    curSpread[BIN_COUNT - 1] = curPower[BIN_COUNT - 1]

    historyCount += 1

    // Carry spread values backward to earlier frames BEFORE writing current slot (exact shazamio-core order)
    for (let li = 0; li < SPREAD_BACK_LAGS.length; li++) {
      const earlier = spreadHistory[slotAtLag(SPREAD_BACK_LAGS[li])]
      for (let b = 0; b < BIN_COUNT; b++) {
        if (curSpread[b] > earlier[b]) earlier[b] = curSpread[b]
      }
    }

    const currSlot = slotAtLag(0)
    powerHistory[currSlot].set(curPower)
    spreadHistory[currSlot].set(curSpread)

    if (historyCount > PEAK_LAG) {
      const frameIndex = historyCount - 1 - PEAK_LAG
      const candidate = powerHistory[slotAtLag(PEAK_LAG)]
      const reference = spreadHistory[slotAtLag(REFERENCE_LAG)]

      const timeRefSlots: Float32Array[] = []
      for (let ti = 0; ti < TIME_NEIGHBOURS.length; ti++) {
        const d = TIME_NEIGHBOURS[ti]
        timeRefSlots.push(spreadHistory[slotAtLag(REFERENCE_LAG - d)])
        timeRefSlots.push(spreadHistory[slotAtLag(REFERENCE_LAG + d)])
      }

      for (let bin = FIRST_PEAK_BIN; bin <= LAST_PEAK_BIN; bin++) {
        const p = candidate[bin]
        const below = bin - 1
        if (p < MIN_PEAK_POWER || p < reference[below]) continue

        let isPeak = true
        for (let fi = 0; fi < FREQ_NEIGHBOURS.length; fi++) {
          const d = FREQ_NEIGHBOURS[fi]
          if (p <= reference[below - d] || p <= reference[below + d]) {
            isPeak = false
            break
          }
        }
        if (!isPeak) continue

        for (let ti = 0; ti < timeRefSlots.length; ti++) {
          if (p <= timeRefSlots[ti][below]) {
            isPeak = false
            break
          }
        }
        if (!isPeak) continue

        const mag = logMagnitude(p)
        const refinedBin = refineBin(
          bin,
          logMagnitude(candidate[bin - 1]),
          mag,
          logMagnitude(candidate[bin + 1])
        )
        const freqHz = Math.floor((refinedBin * 125) / 1024)
        const band = bandForFrequencyHz(freqHz)
        if (band < 0) continue

        peaksByBand[band].push({
          frame: frameIndex,
          magnitude: Math.max(0, Math.min(0xffff, Math.trunc(mag))),
          refinedBin,
        })
      }
    }
  }

  // Encode binary payload
  const bodyChunks: number[] = []
  let peakCount = 0
  for (let band = 0; band < 4; band++) {
    const peaks = peaksByBand[band]
    if (!peaks.length) continue
    peakCount += peaks.length
    const encoded = encodePeaks(peaks)
    const marker = (BAND_MARKER_BASE + band) >>> 0
    const len = encoded.length >>> 0
    bodyChunks.push(
      marker & 0xff,
      (marker >>> 8) & 0xff,
      (marker >>> 16) & 0xff,
      (marker >>> 24) & 0xff,
      len & 0xff,
      (len >>> 8) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 24) & 0xff
    )
    for (let i = 0; i < encoded.length; i++) bodyChunks.push(encoded[i])
    const pad = (4 - (encoded.length % 4)) % 4
    for (let p = 0; p < pad; p++) bodyChunks.push(0)
  }

  const bodyLength = (bodyChunks.length + 8) >>> 0
  const paddedSampleCount = (samples.length + Math.floor((SAMPLE_RATE_HZ * 24) / 100)) >>> 0
  const sampleRateId = 3 // 16000 Hz
  const totalBytes = 48 + bodyLength
  const binary = new Uint8Array(totalBytes)

  const headerWords = [
    HEADER_MAGIC,
    0, // CRC32 placeholder
    bodyLength,
    HEADER_SECOND_MAGIC,
    0,
    0,
    0,
    (sampleRateId << 27) >>> 0,
    0,
    0,
    paddedSampleCount,
    HEADER_FIXED_VALUE,
    BODY_MAGIC,
    bodyLength,
  ]
  for (let i = 0; i < headerWords.length; i++) {
    writeU32LE(binary, i * 4, headerWords[i] >>> 0)
  }
  for (let i = 0; i < bodyChunks.length; i++) {
    binary[56 + i] = bodyChunks[i]
  }
  const checksum = crc32(binary, 8)
  writeU32LE(binary, 4, checksum)

  const uri = DATA_URI_PREFIX + Buffer.from(binary).toString('base64')
  const durationMs = Math.trunc((samples.length / SAMPLE_RATE_HZ) * 1000)

  return {
    sampleRateHz: SAMPLE_RATE_HZ,
    sampleCount: samples.length,
    durationMs,
    peakCount,
    uri,
    binary,
  }
}

const randomUuid = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
    .replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0
      const v = c === 'x' ? r : (r & 0x3) | 0x8
      return v.toString(16)
    })
    .toUpperCase()

export const parseShazamResponse = (raw: any): RecognizedTrack[] => {
  if (!raw || typeof raw !== 'object') return []
  const matches = Array.isArray(raw.matches) ? raw.matches : []
  const track = raw.track
  if (!matches.length || !track || !track.title) return []

  const sections = Array.isArray(track.sections) ? track.sections : []
  const songSection = sections.find((s: any) => s?.type === 'SONG')
  const lyricsSection = sections.find((s: any) => s?.type === 'LYRICS')
  const metadata = Array.isArray(songSection?.metadata) ? songSection.metadata : []
  const album =
    metadata.find((m: any) => m?.title === 'Album' || m?.title === '专辑')?.text || ''
  const releaseYear =
    metadata.find((m: any) => m?.title === 'Released' || m?.title === '发行时间')?.text || undefined
  const cover = String(
    track.images?.coverarthq || track.images?.coverart || track.images?.background || ''
  ).replace(/^http:\/\//i, 'https://')

  const lyricLines = Array.isArray(lyricsSection?.text) ? lyricsSection.text : []
  const lyricSnippet = lyricLines.filter(Boolean).slice(0, 4).join('\n') || undefined
  const firstMatch = matches[0] || {}
  const offsetSeconds =
    typeof firstMatch.offset === 'number' && Number.isFinite(firstMatch.offset)
      ? Math.max(0, Math.round(firstMatch.offset))
      : undefined

  return [
    {
      id: `shazam_${track.key || `${track.title}_${track.subtitle}`}`,
      title: String(track.title).trim(),
      artist: String(track.subtitle || '未知歌手').trim(),
      album: String(album).trim(),
      cover,
      releaseYear,
      offsetSeconds,
      lyricSnippet,
      engine: 'shazam',
      score: 0.92,
      shazamKey: track.key ? String(track.key) : undefined,
      recognizedAt: Date.now(),
    },
  ]
}

export const recognizeWithShazam = async (
  samples16k: Int16Array,
  timeout = 10000
): Promise<RecognizedTrack[]> => {
  const fp = buildShazamFingerprint(samples16k)
  if (fp.peakCount < 4) return []

  const url =
    `https://amp.shazam.com/discovery/v5/zh/CN/iphone/-/tag/${randomUuid()}/${randomUuid()}` +
    '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3'

  const payload = {
    timezone: 'Asia/Shanghai',
    signature: {
      uri: fp.uri,
      samplems: fp.durationMs,
    },
    timestamp: Date.now(),
    context: {},
    geolocation: {},
  }

  const req = httpFetch(url, {
    method: 'post',
    timeout,
    credentials: 'omit',
    headers: {
      'X-Shazam-Platform': 'IPHONE',
      'X-Shazam-AppVersion': '14.1.0',
      Accept: '*/*',
      'Content-Type': 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    },
    body: payload,
  })

  const { statusCode, body } = await req.promise
  if (statusCode !== 200) {
    throw new Error(`Shazam 识别服务返回 HTTP ${statusCode}`)
  }
  const parsed = typeof body === 'string' ? JSON.parse(body) : body
  return parseShazamResponse(parsed)
}
