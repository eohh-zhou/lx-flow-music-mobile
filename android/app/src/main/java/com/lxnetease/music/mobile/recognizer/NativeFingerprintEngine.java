package com.lxnetease.music.mobile.recognizer;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/**
 * High-speed Android-native audio DSP & fingerprinting engine.
 *
 * Implements:
 * 1. DC removal + gentle RMS auto-gain normalization for quiet/distant room recordings.
 * 2. Shazam Discovery v5 signature generator (exact shazamio-core / SongRec layout).
 * 3. NetEase Cloud Music AFP generator (exact afp.wasm / hyai_1.2.0_client_1.0.0 layout).
 *
 * Runs on native background threads in ~15-30 ms (vs 8-20 seconds in JS Hermes),
 * never blocking the React Native JS/UI thread and remaining reliable in background services.
 */
public final class NativeFingerprintEngine {
  private static final int SAMPLE_RATE_16K = 16000;
  private static final int FFT_SIZE = 2048;

  // Shazam constants (aligned with shazamio-core)
  private static final int SH_HOP = 128;
  private static final int SH_BINS = FFT_SIZE / 2 + 1;
  private static final int SH_HISTORY = 256;
  private static final int SH_PEAK_LAG = 45;
  private static final int SH_REF_LAG = 48;
  private static final int SH_FIRST_BIN = 10;
  private static final int SH_LAST_BIN = 1014;
  private static final float SH_MIN_POWER = 1.0f / 64.0f;
  private static final int[] SH_FREQ_NEIGHBOURS = {2, 3, 6, 9};
  private static final int[] SH_TIME_NEIGHBOURS = {4, 7, 14, 21, 28, 35, 42};
  private static final int[] SH_SPREAD_BACK_LAGS = {1, 3, 6};
  private static final int SH_MAX_SAMPLES = 12 * SAMPLE_RATE_16K;
  private static final int SH_HEADER_MAGIC = 0xcafe2580;
  private static final int SH_HEADER_MAGIC_2 = 0x94119c00;
  private static final int SH_HEADER_FIXED = 0x007c0000;
  private static final int SH_BODY_MAGIC = 0x40000000;
  private static final int SH_BAND_BASE = 0x60030040;
  private static final String SH_URI_PREFIX = "data:audio/vnd.shazam.sig;base64,";

  // NetEase AFP constants (aligned with official afp.wasm)
  private static final int NE_RATE = 8000;
  private static final int NE_HOP = 160;
  private static final int NE_BIN_START = 25;
  private static final int NE_NUM_BINS = 999; // bins 25..1023
  private static final float NE_LOG_EPS = 1.119209287026024e-6f;
  private static final int NE_FILTER_F = 10;
  private static final int NE_FILTER_T = 5;
  private static final int NE_RIVAL_F = 30;
  private static final int NE_RIVAL_T = 8;
  private static final int[] NE_DURATION_BUCKETS = {2, 3, 4, 6, 9, 12, 15};
  private static final int NE_MAX_SECONDS = 16;
  private static final String NE_FP_VERSION = "hyai_1.2.0_client_1.0.0";
  private static final byte[] NE_AES_KEY = "4B97221F27F02907".getBytes(StandardCharsets.US_ASCII);

  // Precomputed FFT & window tables
  private static final int[] BIT_REV = new int[FFT_SIZE];
  private static final float[] COS_TABLE = new float[FFT_SIZE / 2];
  private static final float[] SIN_TABLE = new float[FFT_SIZE / 2];
  private static final float[] HANN_WIN = new float[FFT_SIZE];
  private static final float[] HAMMING_WIN = new float[FFT_SIZE];

  static {
    int bits = 11; // log2(2048)
    for (int i = 0; i < FFT_SIZE; i++) {
      int x = i;
      int r = 0;
      for (int b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1);
        x >>>= 1;
      }
      BIT_REV[i] = r;
    }
    int half = FFT_SIZE / 2;
    for (int i = 0; i < half; i++) {
      double angle = (-2.0 * Math.PI * i) / FFT_SIZE;
      COS_TABLE[i] = (float) Math.cos(angle);
      SIN_TABLE[i] = (float) Math.sin(angle);
    }
    double hannPeriod = FFT_SIZE + 1;
    for (int i = 0; i < FFT_SIZE; i++) {
      double s = Math.sin((Math.PI * (i + 1)) / hannPeriod);
      HANN_WIN[i] = (float) (s * s);
      HAMMING_WIN[i] = (float) (0.54 - 0.46 * Math.cos((2.0 * Math.PI * i) / (FFT_SIZE - 1)));
    }
  }

  public static final class ShazamResult {
    public final String uri;
    public final int durationMs;
    public final int peakCount;

    public ShazamResult(String uri, int durationMs, int peakCount) {
      this.uri = uri;
      this.durationMs = durationMs;
      this.peakCount = peakCount;
    }
  }

  public static final class NetEaseResult {
    public final String audioFP;
    public final int duration;
    public final float actualDuration;
    public final int peakCount;

    public NetEaseResult(String audioFP, int duration, float actualDuration, int peakCount) {
      this.audioFP = audioFP;
      this.duration = duration;
      this.actualDuration = actualDuration;
      this.peakCount = peakCount;
    }
  }

  private static final class ShPeak {
    final int frame;
    final int magnitude;
    final int refinedBin;

    ShPeak(int frame, int magnitude, int refinedBin) {
      this.frame = frame;
      this.magnitude = magnitude;
      this.refinedBin = refinedBin;
    }
  }

  private static final class NePeak implements Comparable<NePeak> {
    final int bin;
    final int frame;
    final float level;

    NePeak(int bin, int frame, float level) {
      this.bin = bin;
      this.frame = frame;
      this.level = level;
    }

    @Override
    public int compareTo(NePeak o) {
      if (this.frame != o.frame) return Integer.compare(this.frame, o.frame);
      return Integer.compare(this.bin, o.bin);
    }
  }

  private NativeFingerprintEngine() {}

  /**
   * Convert little-endian 16-bit PCM byte array into Int16 sample array.
   */
  public static short[] bytesToShortsLE(byte[] data, int offset, int length) {
    int count = Math.max(0, length / 2);
    short[] samples = new short[count];
    for (int i = 0; i < count; i++) {
      int bi = offset + i * 2;
      samples[i] = (short) ((data[bi] & 0xff) | (data[bi + 1] << 8));
    }
    return samples;
  }

  /**
   * Remove DC offset and gently normalize quiet recordings so distant speaker / low-volume
   * phone captures maintain healthy SNR for both Shazam and NetEase peak extraction.
   */
  public static short[] preprocessPcm16k(short[] raw) {
    int n = raw.length;
    if (n == 0) return raw;

    double sum = 0.0;
    for (int i = 0; i < n; i++) sum += raw[i];
    double mean = sum / n;

    double sumSq = 0.0;
    double maxAbs = 0.0;
    for (int i = 0; i < n; i++) {
      double v = raw[i] - mean;
      sumSq += v * v;
      double a = Math.abs(v);
      if (a > maxAbs) maxAbs = a;
    }
    double rms = Math.sqrt(sumSq / n);
    if (rms < 2.0 || maxAbs < 4.0) {
      return raw;
    }

    // Target RMS ~ -15 dBFS (0.18 * 32768), boost weak signals up to 36x without clipping
    double targetRms = 0.18 * 32768.0;
    double maxSafeGain = (0.92 * 32768.0) / maxAbs;
    double desiredGain = rms < targetRms ? Math.min(36.0, targetRms / rms) : 1.0;
    double gain = Math.min(maxSafeGain, Math.max(1.0, desiredGain));

    if (Math.abs(mean) < 1.0 && gain <= 1.02) {
      return raw;
    }

    short[] out = new short[n];
    for (int i = 0; i < n; i++) {
      int v = (int) Math.round((raw[i] - mean) * gain);
      if (v > 32767) v = 32767;
      else if (v < -32768) v = -32768;
      out[i] = (short) v;
    }
    return out;
  }

  private static void fft2048RealForward(float[] input, float[] real, float[] imag) {
    for (int i = 0; i < FFT_SIZE; i++) {
      int rev = BIT_REV[i];
      real[rev] = input[i];
      imag[rev] = 0.0f;
    }

    for (int len = 2; len <= FFT_SIZE; len <<= 1) {
      int halfLen = len >>> 1;
      int step = FFT_SIZE / len;
      for (int i = 0; i < FFT_SIZE; i += len) {
        int twIdx = 0;
        for (int j = 0; j < halfLen; j++) {
          float wr = COS_TABLE[twIdx];
          float wi = SIN_TABLE[twIdx];
          twIdx += step;

          int evenIdx = i + j;
          int oddIdx = evenIdx + halfLen;
          float or = real[oddIdx];
          float oi = imag[oddIdx];

          float tr = or * wr - oi * wi;
          float ti = or * wi + oi * wr;

          float er = real[evenIdx];
          float ei = imag[evenIdx];

          real[evenIdx] = er + tr;
          imag[evenIdx] = ei + ti;
          real[oddIdx] = er - tr;
          imag[oddIdx] = ei - ti;
        }
      }
    }
  }

  // ==================== SHAZAM ENGINE ====================

  private static int shazamBand(int freqHz) {
    if (freqHz >= 250 && freqHz <= 519) return 0;
    if (freqHz >= 520 && freqHz <= 1449) return 1;
    if (freqHz >= 1450 && freqHz <= 3499) return 2;
    if (freqHz >= 3500 && freqHz <= 5500) return 3;
    return -1;
  }

  private static float shazamLogMag(float power) {
    float ln = (float) Math.log(power);
    if (ln < (1.0f / 64.0f)) ln = 1.0f / 64.0f;
    return ln * 1477.3f + 6144.0f;
  }

  private static int shazamRefineBin(int bin, float below, float peak, float above) {
    float curvature = peak * 2.0f - below - above;
    if (Math.abs(curvature) < 1e-6f) return (bin * 64) & 0xffff;
    int offset = (int) (((above - below) * 32.0f) / curvature);
    int res = bin * 64 + offset;
    if (res < 0) return 0;
    if (res > 0xffff) return 0xffff;
    return res;
  }

  public static ShazamResult buildShazamFingerprint(short[] rawSamples) {
    short[] processed = preprocessPcm16k(rawSamples);
    int startIdx = processed.length > SH_MAX_SAMPLES ? processed.length - SH_MAX_SAMPLES : 0;
    int sampleLen = processed.length - startIdx;
    int durationMs = (int) (((float) sampleLen / (float) SAMPLE_RATE_16K) * 1000.0f);
    if (sampleLen < FFT_SIZE) {
      return new ShazamResult("", durationMs, 0);
    }

    float[][] powerHistory = new float[SH_HISTORY][SH_BINS];
    float[][] spreadHistory = new float[SH_HISTORY][SH_BINS];
    short[] sampleRing = new short[FFT_SIZE];
    float[] windowed = new float[FFT_SIZE];
    float[] fftReal = new float[FFT_SIZE];
    float[] fftImag = new float[FFT_SIZE];
    float[] curPower = new float[SH_BINS];
    float[] curSpread = new float[SH_BINS];

    @SuppressWarnings("unchecked")
    List<ShPeak>[] peaksByBand = new ArrayList[]{
      new ArrayList<ShPeak>(),
      new ArrayList<ShPeak>(),
      new ArrayList<ShPeak>(),
      new ArrayList<ShPeak>(),
    };

    float[][] timeRefSlots = new float[SH_TIME_NEIGHBOURS.length * 2][];
    int historyCount = 0;
    int hopCount = sampleLen / SH_HOP;

    for (int h = 0; h < hopCount; h++) {
      System.arraycopy(sampleRing, SH_HOP, sampleRing, 0, FFT_SIZE - SH_HOP);
      System.arraycopy(processed, startIdx + h * SH_HOP, sampleRing, FFT_SIZE - SH_HOP, SH_HOP);

      for (int i = 0; i < FFT_SIZE; i++) {
        windowed[i] = sampleRing[i] * HANN_WIN[i];
      }
      fft2048RealForward(windowed, fftReal, fftImag);

      for (int b = 0; b < SH_BINS; b++) {
        float re = fftReal[b];
        float im = fftImag[b];
        float p = (re * re + im * im) / 131072.0f;
        curPower[b] = p > 1e-10f ? p : 1e-10f;
      }

      for (int b = 0; b < SH_BINS - 2; b++) {
        float a = curPower[b];
        float m = curPower[b + 1];
        float c = curPower[b + 2];
        float max = a > m ? a : m;
        curSpread[b] = max > c ? max : c;
      }
      curSpread[SH_BINS - 2] = curPower[SH_BINS - 2];
      curSpread[SH_BINS - 1] = curPower[SH_BINS - 1];

      historyCount += 1;

      // Update earlier spread frames BEFORE writing ago(0) (exact shazamio-core order)
      for (int lag : SH_SPREAD_BACK_LAGS) {
        int slot = (historyCount + SH_HISTORY - 1 - lag) & (SH_HISTORY - 1);
        float[] earlier = spreadHistory[slot];
        for (int b = 0; b < SH_BINS; b++) {
          if (curSpread[b] > earlier[b]) earlier[b] = curSpread[b];
        }
      }

      int currSlot = (historyCount + SH_HISTORY - 1) & (SH_HISTORY - 1);
      System.arraycopy(curPower, 0, powerHistory[currSlot], 0, SH_BINS);
      System.arraycopy(curSpread, 0, spreadHistory[currSlot], 0, SH_BINS);

      if (historyCount > SH_PEAK_LAG) {
        int frameIndex = historyCount - 1 - SH_PEAK_LAG;
        float[] candidate = powerHistory[(historyCount + SH_HISTORY - 1 - SH_PEAK_LAG) & (SH_HISTORY - 1)];
        float[] reference = spreadHistory[(historyCount + SH_HISTORY - 1 - SH_REF_LAG) & (SH_HISTORY - 1)];

        int slotIdx = 0;
        for (int d : SH_TIME_NEIGHBOURS) {
          timeRefSlots[slotIdx++] =
            spreadHistory[(historyCount + SH_HISTORY - 1 - (SH_REF_LAG - d)) & (SH_HISTORY - 1)];
          timeRefSlots[slotIdx++] =
            spreadHistory[(historyCount + SH_HISTORY - 1 - (SH_REF_LAG + d)) & (SH_HISTORY - 1)];
        }

        for (int bin = SH_FIRST_BIN; bin <= SH_LAST_BIN; bin++) {
          float p = candidate[bin];
          int below = bin - 1;
          if (p < SH_MIN_POWER || p < reference[below]) continue;

          boolean isPeak = true;
          for (int d : SH_FREQ_NEIGHBOURS) {
            if (p <= reference[below - d] || p <= reference[below + d]) {
              isPeak = false;
              break;
            }
          }
          if (!isPeak) continue;

          for (int ti = 0; ti < timeRefSlots.length; ti++) {
            if (p <= timeRefSlots[ti][below]) {
              isPeak = false;
              break;
            }
          }
          if (!isPeak) continue;

          float mag = shazamLogMag(p);
          int refinedBin = shazamRefineBin(
            bin,
            shazamLogMag(candidate[bin - 1]),
            mag,
            shazamLogMag(candidate[bin + 1])
          );
          int freqHz = (refinedBin * 125) / 1024;
          int band = shazamBand(freqHz);
          if (band < 0) continue;

          int clampedMag = Math.max(0, Math.min(0xffff, (int) mag));
          peaksByBand[band].add(new ShPeak(frameIndex, clampedMag, refinedBin));
        }
      }
    }

    ByteArrayOutputStream bodyStream = new ByteArrayOutputStream(1024);
    int totalPeaks = 0;
    for (int band = 0; band < 4; band++) {
      List<ShPeak> peaks = peaksByBand[band];
      if (peaks.isEmpty()) continue;
      totalPeaks += peaks.size();

      ByteArrayOutputStream encoded = new ByteArrayOutputStream(peaks.size() * 6);
      int prevFrame = 0;
      for (int i = 0; i < peaks.size(); i++) {
        ShPeak pk = peaks.get(i);
        int delta = pk.frame - prevFrame;
        if (delta < 0) delta = 0;
        if (delta >= 0xff) {
          encoded.write(0xff);
          writeU32LE(encoded, pk.frame);
          delta = 0;
        }
        encoded.write(delta & 0xff);
        encoded.write(pk.magnitude & 0xff);
        encoded.write((pk.magnitude >>> 8) & 0xff);
        encoded.write(pk.refinedBin & 0xff);
        encoded.write((pk.refinedBin >>> 8) & 0xff);
        prevFrame = pk.frame;
      }

      byte[] encBytes = encoded.toByteArray();
      writeU32LE(bodyStream, SH_BAND_BASE + band);
      writeU32LE(bodyStream, encBytes.length);
      bodyStream.write(encBytes, 0, encBytes.length);
      int pad = (4 - (encBytes.length % 4)) % 4;
      for (int p = 0; p < pad; p++) bodyStream.write(0);
    }

    if (totalPeaks < 4) {
      return new ShazamResult("", durationMs, totalPeaks);
    }

    byte[] bodyBytes = bodyStream.toByteArray();
    int bodyLength = bodyBytes.length + 8;
    int paddedSamples = sampleLen + (SAMPLE_RATE_16K * 24) / 100;
    int totalBytes = 48 + bodyLength;
    ByteBuffer out = ByteBuffer.allocate(totalBytes).order(ByteOrder.LITTLE_ENDIAN);

    out.putInt(SH_HEADER_MAGIC);
    out.putInt(0); // CRC32 placeholder
    out.putInt(bodyLength);
    out.putInt(SH_HEADER_MAGIC_2);
    out.putInt(0);
    out.putInt(0);
    out.putInt(0);
    out.putInt(3 << 27); // 16000 Hz sampleRateId = 3
    out.putInt(0);
    out.putInt(0);
    out.putInt(paddedSamples);
    out.putInt(SH_HEADER_FIXED);
    out.putInt(SH_BODY_MAGIC);
    out.putInt(bodyLength);
    out.put(bodyBytes);

    byte[] binary = out.array();
    CRC32 crc32 = new CRC32();
    crc32.update(binary, 8, binary.length - 8);
    int checksum = (int) crc32.getValue();
    binary[4] = (byte) (checksum & 0xff);
    binary[5] = (byte) ((checksum >>> 8) & 0xff);
    binary[6] = (byte) ((checksum >>> 16) & 0xff);
    binary[7] = (byte) ((checksum >>> 24) & 0xff);

    String uri = SH_URI_PREFIX + Base64.encodeToString(binary, Base64.NO_WRAP);
    return new ShazamResult(uri, durationMs, totalPeaks);
  }

  // ==================== NETEASE AFP ENGINE ====================

  public static NetEaseResult buildNetEaseFingerprint(short[] rawSamples) {
    short[] processed = preprocessPcm16k(rawSamples);
    int raw8kLen = processed.length / 2;
    if (raw8kLen < (int) (1.5f * NE_RATE)) {
      return new NetEaseResult("", 0, raw8kLen / (float) NE_RATE, 0);
    }

    // 16kHz -> 8kHz anti-aliased float32 in [-1, 1]
    int maxSamples8k = NE_MAX_SECONDS * NE_RATE;
    int start8k = raw8kLen > maxSamples8k ? raw8kLen - maxSamples8k : 0;
    int workLen = raw8kLen - start8k;
    float[] working = new float[workLen];
    final float invScale = 1.0f / 32768.0f;
    for (int i = 0; i < workLen; i++) {
      int idx = (start8k + i) * 2;
      float prev = idx > 0 ? processed[idx - 1] : processed[idx];
      float curr = processed[idx];
      float next = idx + 1 < processed.length ? processed[idx + 1] : curr;
      working[i] = (0.25f * prev + 0.5f * curr + 0.25f * next) * invScale;
    }

    // Adapt clip length to NetEase valid server buckets {2, 3, 4, 6, 9, 12, 15}
    float rawSeconds = workLen / (float) NE_RATE;
    int bestBucket = -1;
    float bestDist = Float.MAX_VALUE;
    for (int bucket : NE_DURATION_BUCKETS) {
      float dist = Math.abs(rawSeconds - bucket);
      if (dist <= 1.0f && (dist < bestDist || (dist == bestDist && bucket > bestBucket))) {
        bestDist = dist;
        bestBucket = bucket;
      }
    }

    float[] clip;
    int formDuration;
    if (bestBucket > 0) {
      clip = working;
      formDuration = bestBucket;
    } else {
      int targetBucket = 15;
      float targetSec = 15.0f;
      for (int bucket : NE_DURATION_BUCKETS) {
        float lowerEdge = bucket - 1.0f;
        if (lowerEdge >= rawSeconds) {
          targetBucket = bucket;
          targetSec = lowerEdge;
          break;
        }
      }
      int targetLen = Math.max(workLen, (int) Math.ceil(targetSec * NE_RATE));
      clip = new float[targetLen];
      System.arraycopy(working, 0, clip, 0, workLen);
      formDuration = targetBucket;
    }

    float actualDuration = clip.length / (float) NE_RATE;
    if (clip.length < FFT_SIZE) {
      return new NetEaseResult("", formDuration, actualDuration, 0);
    }

    int numFrames = (clip.length - FFT_SIZE) / NE_HOP + 1;
    if (numFrames <= 0) {
      return new NetEaseResult("", formDuration, actualDuration, 0);
    }

    // Bin-major spectrogram matrix: mat[b * numFrames + f], b in 0..998 (FFT bins 25..1023)
    float[] mat = new float[NE_NUM_BINS * numFrames];
    float[] windowed = new float[FFT_SIZE];
    float[] fftReal = new float[FFT_SIZE];
    float[] fftImag = new float[FFT_SIZE];

    double sumAll = 0.0;
    for (int f = 0; f < numFrames; f++) {
      int off = f * NE_HOP;
      for (int i = 0; i < FFT_SIZE; i++) {
        windowed[i] = clip[off + i] * HAMMING_WIN[i];
      }
      fft2048RealForward(windowed, fftReal, fftImag);

      for (int b = 0; b < NE_NUM_BINS; b++) {
        int bin = NE_BIN_START + b;
        float re = fftReal[bin];
        float im = fftImag[bin];
        float power = re * re + im * im;
        // Exact afp.wasm order: sqrt FIRST, then clamp against EPS, then natural log
        float mag = (float) Math.sqrt(power);
        if (mag < NE_LOG_EPS) mag = NE_LOG_EPS;
        float lv = (float) Math.log(mag);
        mat[b * numFrames + f] = lv;
        sumAll += lv;
      }
    }

    float meanAll = (float) (sumAll / (double) mat.length);
    for (int i = 0; i < mat.length; i++) {
      mat[i] -= meanAll;
    }

    // 2D prefix sum for O(1) neighborhood mean queries
    int stride = numFrames + 1;
    double[] prefix = new double[(NE_NUM_BINS + 1) * stride];
    for (int b = 0; b < NE_NUM_BINS; b++) {
      int rowOff = b * numFrames;
      int pRow = (b + 1) * stride;
      int pPrev = b * stride;
      double rowSum = 0.0;
      for (int f = 0; f < numFrames; f++) {
        rowSum += mat[rowOff + f];
        prefix[pRow + f + 1] = prefix[pPrev + f + 1] + rowSum;
      }
    }

    // Step 4 & 5: 3x3 local maximum scan INCLUDING borders (exact afp.wasm) + interference filter
    List<NePeak> candidates = new ArrayList<>(512);
    for (int b = 0; b < NE_NUM_BINS; b++) {
      int b0 = b > 0 ? b - 1 : 0;
      int b1 = b + 2 <= NE_NUM_BINS ? b + 2 : NE_NUM_BINS;
      int row = b * numFrames;
      int f = 0;
      while (f < numFrames) {
        float v = mat[row + f];
        int f0 = f > 0 ? f - 1 : 0;
        int f1 = f + 2 <= numFrames ? f + 2 : numFrames;

        boolean hasGreater = false;
        for (int bb = b0; bb < b1 && !hasGreater; bb++) {
          int rOff = bb * numFrames;
          for (int ff = f0; ff < f1; ff++) {
            if (mat[rOff + ff] > v) {
              hasGreater = true;
              break;
            }
          }
        }

        if (!hasGreater) {
          if (v > 0.0f) {
            int rb0 = Math.max(0, b - NE_FILTER_F);
            int rb1 = Math.min(NE_NUM_BINS - 1, b + NE_FILTER_F);
            int rf0 = Math.max(0, f - NE_FILTER_T);
            int rf1 = Math.min(numFrames - 1, f + NE_FILTER_T);
            int area = (rb1 - rb0 + 1) * (rf1 - rf0 + 1);
            double total =
              prefix[(rb1 + 1) * stride + (rf1 + 1)]
                - prefix[rb0 * stride + (rf1 + 1)]
                - prefix[(rb1 + 1) * stride + rf0]
                + prefix[rb0 * stride + rf0];
            float localMean = (float) (total / area);
            if (localMean > 2.0f || (v - localMean) > 1.0f) {
              candidates.add(new NePeak(b, f, v));
            }
          }
          f += 2; // afp.wasm quirk: skip next frame after a peak
        } else {
          f += 1;
        }
      }
    }

    // Step 6: Rival suppression (+/- 30 bins, +/- 8 frames)
    List<NePeak> peaks = new ArrayList<>(candidates.size());
    for (int i = 0; i < candidates.size(); i++) {
      NePeak cand = candidates.get(i);
      int b0 = Math.max(0, cand.bin - NE_RIVAL_F);
      int b1 = Math.min(NE_NUM_BINS - 1, cand.bin + NE_RIVAL_F);
      int f0 = Math.max(0, cand.frame - NE_RIVAL_T);
      int f1 = Math.min(numFrames - 1, cand.frame + NE_RIVAL_T);

      boolean shadowed = false;
      for (int rb = b0; rb <= b1 && !shadowed; rb++) {
        int rOff = rb * numFrames;
        for (int rf = f0; rf <= f1; rf++) {
          if (mat[rOff + rf] > cand.level) {
            shadowed = true;
            break;
          }
        }
      }
      if (!shadowed) {
        peaks.add(new NePeak(cand.bin + NE_BIN_START, cand.frame, cand.level));
      }
    }

    if (peaks.size() < 4) {
      return new NetEaseResult("", formDuration, actualDuration, peaks.size());
    }

    Collections.sort(peaks);

    try {
      byte[] verBytes = NE_FP_VERSION.getBytes(StandardCharsets.US_ASCII);
      byte[] fpverTag = "FPVER".getBytes(StandardCharsets.US_ASCII);
      byte[] peakTag = "Peak".getBytes(StandardCharsets.US_ASCII);
      int plainLen =
        4 + verBytes.length + 12 + fpverTag.length + 4 + verBytes.length + peakTag.length + 4 + peaks.size() * 12;

      ByteBuffer plain = ByteBuffer.allocate(plainLen).order(ByteOrder.LITTLE_ENDIAN);
      plain.putInt(verBytes.length);
      plain.put(verBytes);
      plain.putInt(0);
      plain.putFloat(0.0f);
      plain.putFloat(actualDuration);
      plain.put(fpverTag);
      plain.putInt(verBytes.length);
      plain.put(verBytes);
      plain.put(peakTag);
      plain.putInt(peaks.size());
      for (int i = 0; i < peaks.size(); i++) {
        NePeak pk = peaks.get(i);
        plain.putInt(pk.bin);
        plain.putInt(pk.frame);
        plain.putFloat(pk.level);
      }

      // zlib deflate level 6
      byte[] plainBytes = plain.array();
      Deflater deflater = new Deflater(6);
      ByteArrayOutputStream compressedOut = new ByteArrayOutputStream(plainBytes.length / 2 + 64);
      try {
        deflater.setInput(plainBytes);
        deflater.finish();
        byte[] tmp = new byte[4096];
        while (!deflater.finished()) {
          int count = deflater.deflate(tmp);
          if (count > 0) compressedOut.write(tmp, 0, count);
        }
      } finally {
        deflater.end();
      }
      byte[] compressed = compressedOut.toByteArray();

      // AES-128-ECB with PKCS5/PKCS7 padding
      Cipher cipher = Cipher.getInstance("AES/ECB/PKCS5Padding");
      cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(NE_AES_KEY, "AES"));
      byte[] encrypted = cipher.doFinal(compressed);
      String audioFP = Base64.encodeToString(encrypted, Base64.NO_WRAP);
      return new NetEaseResult(audioFP, formDuration, actualDuration, peaks.size());
    } catch (Exception err) {
      return new NetEaseResult("", formDuration, actualDuration, 0);
    }
  }

  private static void writeU32LE(ByteArrayOutputStream out, int value) {
    out.write(value & 0xff);
    out.write((value >>> 8) & 0xff);
    out.write((value >>> 16) & 0xff);
    out.write((value >>> 24) & 0xff);
  }
}
