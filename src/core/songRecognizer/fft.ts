/**
 * Zero-dependency in-place radix-2 Cooley-Tukey FFT optimized for 2048-point audio frames.
 * Uses precomputed bit-reversal and twiddle tables in Float32/Float64 typed arrays
 * so both Shazam and NetEase AFP engines run cleanly under React Native Hermes and Node.js.
 */
export class Radix2FFT {
  readonly size: number
  private readonly bitRev: Uint16Array
  private readonly cosTable: Float64Array
  private readonly sinTable: Float64Array

  constructor(size: number) {
    if ((size & (size - 1)) !== 0 || size < 2) {
      throw new Error(`FFT size must be a power of 2, received ${size}`)
    }
    this.size = size
    this.bitRev = new Uint16Array(size)
    const bits = Math.round(Math.log2(size))
    for (let i = 0; i < size; i++) {
      let x = i
      let r = 0
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1)
        x >>= 1
      }
      this.bitRev[i] = r
    }

    const half = size >> 1
    this.cosTable = new Float64Array(half)
    this.sinTable = new Float64Array(half)
    for (let i = 0; i < half; i++) {
      const angle = (-2 * Math.PI * i) / size
      this.cosTable[i] = Math.cos(angle)
      this.sinTable[i] = Math.sin(angle)
    }
  }

  /**
   * Compute forward DFT of real-valued signal `input` (length = size),
   * writing complex spectrum into `real` and `imag` (each length = size).
   */
  realForward(input: ArrayLike<number>, real: Float32Array, imag: Float32Array): void {
    const n = this.size
    const bitRev = this.bitRev
    for (let i = 0; i < n; i++) {
      real[bitRev[i]] = input[i]
      imag[bitRev[i]] = 0
    }

    const cosTable = this.cosTable
    const sinTable = this.sinTable

    for (let len = 2; len <= n; len <<= 1) {
      const halfLen = len >> 1
      const step = n / len
      for (let i = 0; i < n; i += len) {
        let twiddleIdx = 0
        for (let j = 0; j < halfLen; j++) {
          const wr = cosTable[twiddleIdx]
          const wi = sinTable[twiddleIdx]
          twiddleIdx += step

          const evenIdx = i + j
          const oddIdx = evenIdx + halfLen
          const or = real[oddIdx]
          const oi = imag[oddIdx]

          const tr = or * wr - oi * wi
          const ti = or * wi + oi * wr

          const er = real[evenIdx]
          const ei = imag[evenIdx]

          real[evenIdx] = er + tr
          imag[evenIdx] = ei + ti
          real[oddIdx] = er - tr
          imag[oddIdx] = ei - ti
        }
      }
    }
  }
}

/**
 * Decode Base64-encoded 16-bit little-endian signed mono PCM into an Int16Array.
 */
export const decodePcm16LeBase64 = (base64: string): Int16Array => {
  if (!base64) return new Int16Array(0)
  const buf = Buffer.from(base64, 'base64')
  const sampleCount = Math.floor(buf.length / 2)
  const samples = new Int16Array(sampleCount)
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = buf.readInt16LE(i * 2)
  }
  return samples
}

/**
 * Remove DC offset and apply gentle RMS auto-gain normalization so distant or quiet
 * microphone recordings maintain healthy SNR without clipping.
 */
export const preprocessPcm16k = (raw: Int16Array): Int16Array => {
  const n = raw.length
  if (!n) return raw

  let sum = 0
  for (let i = 0; i < n; i++) sum += raw[i]
  const mean = sum / n

  let sumSq = 0
  let maxAbs = 0
  for (let i = 0; i < n; i++) {
    const v = raw[i] - mean
    sumSq += v * v
    const a = v < 0 ? -v : v
    if (a > maxAbs) maxAbs = a
  }
  const rms = Math.sqrt(sumSq / n)
  if (rms < 2 || maxAbs < 4) return raw

  const targetRms = 0.18 * 32768
  const maxSafeGain = (0.92 * 32768) / maxAbs
  const desiredGain = rms < targetRms ? Math.min(36, targetRms / rms) : 1
  const gain = Math.min(maxSafeGain, Math.max(1, desiredGain))

  if (Math.abs(mean) < 1 && gain <= 1.02) return raw

  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    let v = Math.round((raw[i] - mean) * gain)
    if (v > 32767) v = 32767
    else if (v < -32768) v = -32768
    out[i] = v
  }
  return out
}

/**
 * Downsample 16 kHz Int16 mono PCM to 8 kHz Float32 normalized to [-1, 1]
 * using a lightweight 3-tap anti-aliasing low-pass filter [0.25, 0.5, 0.25].
 */
export const downsample16kTo8kFloat32 = (samples16k: Int16Array): Float32Array => {
  const outLen = Math.floor(samples16k.length / 2)
  if (outLen <= 0) return new Float32Array(0)
  const out = new Float32Array(outLen)
  const invScale = 1 / 32768
  for (let i = 0; i < outLen; i++) {
    const idx = i * 2
    const prev = idx > 0 ? samples16k[idx - 1] : samples16k[idx]
    const curr = samples16k[idx]
    const next = idx + 1 < samples16k.length ? samples16k[idx + 1] : curr
    out[i] = (0.25 * prev + 0.5 * curr + 0.25 * next) * invScale
  }
  return out
}

/**
 * Compute normalized perceptual loudness [0, 1] for an Int16 PCM buffer.
 */
export const computePcmLoudness = (samples: Int16Array): number => {
  if (!samples.length) return 0
  let sumSq = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768
    sumSq += v * v
  }
  const rms = Math.sqrt(sumSq / samples.length)
  if (rms <= 1e-6) return 0
  const db = 20 * Math.log10(rms)
  return Math.max(0, Math.min(1, (db + 52) / 44))
}
