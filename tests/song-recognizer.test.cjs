const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const fs = require('node:fs')
const path = require('node:path')
const CryptoJS = require('crypto-js')
const pako = require('pako')
const { loadModules } = require('./helpers.cjs')

const mobileRoot = path.resolve(__dirname, '..')

function makeSynthMusicPcm16k(seconds = 6) {
  const samples = new Int16Array(Math.floor(seconds * 16000))
  for (let i = 0; i < samples.length; i++) {
    const t = i / 16000
    const left =
      0.3 * Math.sin(2 * Math.PI * (300 + 180 * t) * t) +
      0.22 * Math.sin(2 * Math.PI * 1237 * t) +
      0.16 * Math.sin(2 * Math.PI * 3001 * t)
    const right =
      0.28 * Math.sin(2 * Math.PI * (450 + 240 * t) * t) +
      0.2 * Math.sin(2 * Math.PI * 1601 * t) +
      0.14 * Math.sin(2 * Math.PI * 2699 * t)
    samples[i] = Math.round(((left + right) / 2) * 30000)
  }
  return samples
}

function createRecognizerHarness(overrides = {}) {
  const storageMap = new Map()
  const httpFetch =
    overrides.httpFetch ||
    (() => ({ promise: Promise.resolve({ statusCode: 200, body: {} }) }))

  const load = loadModules({
    '@/utils/request': { httpFetch },
    '@/utils/musicSdk': { default: overrides.musicSdk || {}, ...(overrides.musicSdk || {}) },
    '@/utils': {
      toNewMusicInfo:
        overrides.toNewMusicInfo ||
        ((raw) => ({
          id: `${raw.source || 'wy'}_${raw.songmid || raw.id || '1'}`,
          name: raw.name,
          singer: raw.singer,
          source: raw.source || 'wy',
          interval: raw.interval || '03:30',
          meta: {
            songId: raw.songmid || raw.id || '1',
            albumName: raw.albumName || '',
            picUrl: raw.img || '',
            qualitys: [],
            _qualitys: {},
          },
        })),
    },
    '@/plugins/storage': {
      async getData(key) {
        return storageMap.has(key) ? storageMap.get(key) : null
      },
      async saveData(key, value) {
        storageMap.set(key, value)
      },
      async removeData(key) {
        storageMap.delete(key)
      },
    },
    'crypto-js': { default: CryptoJS, ...CryptoJS },
    pako: { default: pako, ...pako },
  })

  return {
    fft: load('src/core/songRecognizer/fft.ts'),
    shazam: load('src/core/songRecognizer/shazamEngine.ts'),
    netease: load('src/core/songRecognizer/neteaseEngine.ts'),
    service: load('src/core/songRecognizer/service.ts'),
    history: load('src/core/songRecognizer/history.ts'),
    storageMap,
  }
}

test('Radix2FFT locates pure sine frequency bin accurately and PCM utilities decode/downsample cleanly', () => {
  const { fft } = createRecognizerHarness()
  const engine = new fft.Radix2FFT(2048)
  const sr = 16000
  const targetBin = 128 // 1000 Hz exactly
  const signal = new Float32Array(2048)
  for (let i = 0; i < 2048; i++) {
    signal[i] = Math.sin((2 * Math.PI * targetBin * i) / 2048)
  }
  const real = new Float32Array(2048)
  const imag = new Float32Array(2048)
  engine.realForward(signal, real, imag)

  let maxBin = 0
  let maxMag = -1
  for (let b = 0; b <= 1024; b++) {
    const mag = real[b] * real[b] + imag[b] * imag[b]
    if (mag > maxMag) {
      maxMag = mag
      maxBin = b
    }
  }
  assert.equal(maxBin, targetBin)

  // Base64 PCM round-trip
  const buf = Buffer.alloc(8)
  buf.writeInt16LE(1000, 0)
  buf.writeInt16LE(-2000, 2)
  buf.writeInt16LE(16384, 4)
  buf.writeInt16LE(-16384, 6)
  const decoded = fft.decodePcm16LeBase64(buf.toString('base64'))
  assert.deepEqual(Array.from(decoded), [1000, -2000, 16384, -16384])

  // Downsample 16k -> 8k halves length and stays normalized in [-1, 1]
  const s16 = makeSynthMusicPcm16k(2)
  const f8 = fft.downsample16kTo8kFloat32(s16)
  assert.equal(f8.length, 16000)
  for (let i = 0; i < f8.length; i += 500) {
    assert.ok(f8[i] >= -1 && f8[i] <= 1)
  }

  assert.equal(fft.computePcmLoudness(new Int16Array(100)), 0)
  assert.ok(fft.computePcmLoudness(s16) > 0.5)

  // Quiet recording with DC offset gets normalized cleanly without clipping
  const quiet = new Int16Array(4000)
  for (let i = 0; i < quiet.length; i++) {
    quiet[i] = Math.round(500 + 80 * Math.sin((2 * Math.PI * 440 * i) / 16000))
  }
  const norm = fft.preprocessPcm16k(quiet)
  let normMean = 0
  let normMax = 0
  for (let i = 0; i < norm.length; i++) {
    normMean += norm[i]
    if (Math.abs(norm[i]) > normMax) normMax = Math.abs(norm[i])
  }
  normMean /= norm.length
  assert.ok(Math.abs(normMean) < 20, `expected DC removed, mean=${normMean}`)
  assert.ok(normMax > 2000 && normMax <= 32767, `expected quiet audio boosted safely, max=${normMax}`)
})

test('Shazam fingerprint produces valid CRC32 header, data URI, and parses track metadata cleanly', () => {
  const { shazam } = createRecognizerHarness()
  const samples = makeSynthMusicPcm16k(6)
  const fp = shazam.buildShazamFingerprint(samples)

  assert.ok(fp.peakCount > 30, `expected >30 peaks, got ${fp.peakCount}`)
  assert.equal(fp.sampleRateHz, 16000)
  assert.equal(fp.sampleCount, 6 * 16000)
  assert.equal(fp.durationMs, 6000)
  assert.ok(fp.uri.startsWith('data:audio/vnd.shazam.sig;base64,'))

  const raw = Buffer.from(fp.uri.replace('data:audio/vnd.shazam.sig;base64,', ''), 'base64')
  assert.equal(raw.readUInt32LE(0), 0xcafe2580)
  assert.equal(raw.readUInt32LE(4), shazam.crc32(raw, 8))
  assert.equal(raw.readUInt32LE(8), raw.length - 48)
  assert.equal(raw.readUInt32LE(12), 0x94119c00)
  assert.equal(raw.readUInt32LE(28), (3 << 27) >>> 0)
  assert.equal(raw.readUInt32LE(40), 6 * 16000 + 3840)
  assert.equal(raw.readUInt32LE(44), 0x007c0000)
  assert.equal(raw.readUInt32LE(48), 0x40000000)

  const parsed = shazam.parseShazamResponse({
    matches: [{ id: '1', offset: 52.4 }],
    track: {
      key: '297103602',
      title: 'Faded',
      subtitle: 'Alan Walker',
      images: { coverarthq: 'http://cdn.test/faded.jpg' },
      sections: [
        {
          type: 'SONG',
          metadata: [
            { title: 'Album', text: 'Faded - EP' },
            { title: 'Released', text: '2015' },
          ],
        },
        { type: 'LYRICS', text: ['You were the shadow to my light', 'Did you feel us'] },
      ],
    },
  })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].title, 'Faded')
  assert.equal(parsed[0].artist, 'Alan Walker')
  assert.equal(parsed[0].album, 'Faded - EP')
  assert.equal(parsed[0].releaseYear, '2015')
  assert.equal(parsed[0].offsetSeconds, 52)
  assert.equal(parsed[0].cover, 'https://cdn.test/faded.jpg')
  assert.match(parsed[0].lyricSnippet, /shadow to my light/)
})

test('NetEase AFP adapts valid duration buckets, encrypts decryptable hyai payload, and guards abnormal startTime', () => {
  const { netease } = createRecognizerHarness()

  // Duration bucket adaptation
  assert.equal(netease.adaptNetEaseClip(new Float32Array(8000)).formDuration, 0)
  assert.equal(netease.adaptNetEaseClip(new Float32Array(3.2 * 8000)).formDuration, 3)
  assert.equal(netease.adaptNetEaseClip(new Float32Array(6.0 * 8000)).formDuration, 6)
  const gap = netease.adaptNetEaseClip(new Float32Array(7.5 * 8000))
  assert.equal(gap.formDuration, 9)
  assert.ok(gap.actualDuration >= 8.0)
  const over = netease.adaptNetEaseClip(new Float32Array(19 * 8000))
  assert.equal(over.formDuration, 15)
  assert.equal(over.actualDuration, 16)

  // Fingerprint encryption & plaintext format verification
  const fp = netease.buildNetEaseFingerprint(makeSynthMusicPcm16k(6))
  assert.equal(fp.duration, 6)
  assert.ok(fp.peakCount > 0)
  assert.ok(fp.audioFP.length > 40)

  const rawCipher = Buffer.from(fp.audioFP, 'base64')
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from('4B97221F27F02907', 'ascii'), null)
  const compressed = Buffer.concat([decipher.update(rawCipher), decipher.final()])
  const plain = zlib.inflateSync(compressed)
  const verLen = plain.readUInt32LE(0)
  assert.equal(plain.toString('ascii', 4, 4 + verLen), 'hyai_1.2.0_client_1.0.0')
  assert.equal(plain.toString('ascii', 16 + verLen, 21 + verLen), 'FPVER')
  const peakOff = 25 + verLen * 2
  assert.equal(plain.toString('ascii', peakOff, peakOff + 4), 'Peak')
  assert.equal(plain.readUInt32LE(peakOff + 4), fp.peakCount)

  // Match response parsing + bogus offsetSeconds filtering
  const tracks = netease.parseNetEaseMatchResponse({
    code: 200,
    data: {
      result: [
        {
          startTime: 2269000, // Bogus offset > song duration
          song: {
            id: 36990266,
            name: 'Faded',
            duration: 212626,
            artists: [{ name: 'Alan Walker' }],
            album: { name: 'Faded', picUrl: 'http://p2.music.126.net/a.jpg' },
          },
        },
        {
          startTime: 49000, // Valid offset within duration
          song: {
            id: 2160155307,
            name: '双截棍 (Live)',
            duration: 197905,
            artists: [{ name: '周杰伦' }, { name: '向洋' }],
            album: { name: 'Live', picUrl: 'https://p1.music.126.net/b.jpg' },
          },
        },
      ],
    },
  })
  assert.equal(tracks.length, 2)
  assert.equal(tracks[0].offsetSeconds, undefined)
  assert.equal(tracks[0].cover, 'https://p2.music.126.net/a.jpg')
  assert.equal(tracks[1].offsetSeconds, 49)
  assert.equal(tracks[1].artist, '周杰伦 / 向洋')
})

test('mergeRecognizedTracks boosts cross-engine agreement and dual-engine runner isolates single engine errors', async () => {
  const { service } = createRecognizerHarness({
    httpFetch(url) {
      if (url.includes('amp.shazam.com')) {
        return { promise: Promise.reject(new Error('shazam network timeout')) }
      }
      if (url.includes('interface.music.163.com')) {
        return {
          promise: Promise.resolve({
            statusCode: 200,
            body: {
              code: 200,
              data: {
                result: [
                  {
                    startTime: 35000,
                    song: {
                      id: 12345,
                      name: '晴天',
                      duration: 269000,
                      artists: [{ name: '周杰伦' }],
                      album: { name: '叶惠美', picUrl: 'https://img.test/qingtian.jpg' },
                    },
                  },
                ],
              },
            },
          }),
        }
      }
      return { promise: Promise.resolve({ statusCode: 200, body: {} }) }
    },
  })

  const merged = service.mergeRecognizedTracks([
    {
      id: 'shazam_1',
      title: 'Faded',
      artist: 'Alan Walker',
      album: 'Faded - EP',
      cover: 'https://shazam.test/cover.jpg',
      releaseYear: '2015',
      offsetSeconds: 52,
      lyricSnippet: 'You were the shadow',
      engine: 'shazam',
      score: 0.92,
      shazamKey: '297103602',
      recognizedAt: 1,
    },
    {
      id: 'netease_36990266',
      title: 'Faded',
      artist: 'Alan Walker',
      album: '',
      cover: 'https://wy.test/cover.jpg',
      engine: 'netease',
      score: 0.96,
      wySongId: '36990266',
      recognizedAt: 2,
    },
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].wySongId, '36990266')
  assert.equal(merged[0].shazamKey, '297103602')
  assert.equal(merged[0].offsetSeconds, 52)
  assert.equal(merged[0].releaseYear, '2015')
  assert.equal(merged[0].lyricSnippet, 'You were the shadow')
  assert.equal(merged[0].score, 0.99)

  // Even when Shazam throws, NetEase still succeeds cleanly
  const run = await service.recognizePcmDualEngine(makeSynthMusicPcm16k(6), 'dual')
  assert.equal(run.tracks.length, 1)
  assert.equal(run.tracks[0].title, '晴天')
  assert.equal(run.attempts.length, 2)
  assert.ok(run.attempts.some((a) => a.engine === 'shazam' && a.error))
})

test('resolvePlayableMusic prefers direct NetEase ID lookup and falls back to scored multi-source search', async () => {
  const { service } = createRecognizerHarness({
    musicSdk: {
      wy: {
        musicDetail: {
          async getList(ids) {
            if (ids[0] === '36990266') {
              return { list: [{ id: '36990266', source: 'wy', name: 'Faded', singer: 'Alan Walker' }] }
            }
            return { list: [] }
          },
        },
        musicSearch: {
          async search() {
            return {
              list: [
                { id: '1', source: 'wy', name: '晴天 (DJ版)', singer: '某翻唱' },
                { id: '2', source: 'wy', name: '晴天', singer: '周杰伦', albumName: '叶惠美' },
              ],
            }
          },
        },
      },
      tx: { musicSearch: { async search() { return { list: [] } } } },
      kw: { musicSearch: { async search() { return { list: [] } } } },
      kg: { musicSearch: { async search() { return { list: [] } } } },
    },
  })

  const direct = await service.resolvePlayableMusic({
    id: 'netease_36990266',
    title: 'Faded',
    artist: 'Alan Walker',
    album: 'Faded',
    cover: '',
    engine: 'netease',
    score: 0.96,
    wySongId: '36990266',
    recognizedAt: 1,
  })
  assert.equal(direct.name, 'Faded')

  const searched = await service.resolvePlayableMusic({
    id: 'shazam_99',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    cover: '',
    engine: 'shazam',
    score: 0.92,
    recognizedAt: 1,
  })
  assert.equal(searched.name, '晴天')
  assert.equal(searched.singer, '周杰伦')
})

test('recognition history persists, deduplicates, removes single item, and clears', async () => {
  const { history } = createRecognizerHarness()
  assert.deepEqual(Array.from(await history.loadRecognitionHistory()), [])

  await history.recordRecognitionHistory({
    id: 'n1',
    title: '稻香',
    artist: '周杰伦',
    album: '魔杰座',
    cover: '',
    engine: 'netease',
    score: 0.96,
    recognizedAt: 1000,
  })
  await history.recordRecognitionHistory({
    id: 'n2',
    title: 'Faded',
    artist: 'Alan Walker',
    album: 'Faded',
    cover: '',
    engine: 'shazam',
    score: 0.92,
    recognizedAt: 2000,
  })
  // Recording duplicate song moves it back to top without duplicating
  const afterDup = await history.recordRecognitionHistory({
    id: 'n3',
    title: '稻香',
    artist: '周杰伦',
    album: '魔杰座',
    cover: 'https://img.test/dx.jpg',
    engine: 'netease',
    score: 0.98,
    recognizedAt: 3000,
  })
  assert.equal(afterDup.length, 2)
  assert.equal(afterDup[0].title, '稻香')
  assert.equal(afterDup[0].cover, 'https://img.test/dx.jpg')

  const afterRemove = await history.removeRecognitionHistoryItem(afterDup[0].historyId)
  assert.equal(afterRemove.length, 1)
  assert.equal(afterRemove[0].title, 'Faded')

  await history.clearRecognitionHistory()
  assert.equal(history.getCachedRecognitionHistory().length, 0)
})

test('Android native module, manifest permission, navigation and UI entry points are properly wired', () => {
  const manifest = fs.readFileSync(
    path.join(mobileRoot, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  )
  assert.match(manifest, /android\.permission\.RECORD_AUDIO/)

  const mainApp = fs.readFileSync(
    path.join(mobileRoot, 'android/app/src/main/java/com/lxnetease/music/mobile/MainApplication.java'),
    'utf8'
  )
  assert.match(mainApp, /AudioRecognizerPackage/)

  const moduleJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/AudioRecognizerModule.java'
    ),
    'utf8'
  )
  assert.match(moduleJava, /public void startRecording\(Promise promise\)/)
  assert.match(moduleJava, /public void getSnapshot\(int maxDurationMs, Promise promise\)/)
  assert.match(moduleJava, /public void stopRecording\(Promise promise\)/)
  assert.match(moduleJava, /audioRecognizerLevel/)
  assert.match(moduleJava, /public void invalidate\(\)/)

  const headerSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Vertical/Header.tsx'),
    'utf8'
  )
  assert.match(headerSrc, /nav_song_recognizer/)
  assert.match(headerSrc, /svg:mic-wave/)

  const searchHeaderSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/Search/HeaderBar/index.tsx'),
    'utf8'
  )
  assert.match(searchHeaderSrc, /nav_song_recognizer/)

  const mainSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Vertical/Main.tsx'),
    'utf8'
  )
  assert.match(mainSrc, /nav_song_recognizer:\s*SongRecognizer/)

  const screenSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/Views/SongRecognizer/index.tsx'),
    'utf8'
  )
  assert.match(screenSrc, /recognizePcmDualEngine/)
  assert.match(screenSrc, /resolvePlayableMusic/)
  assert.match(screenSrc, /stopAudioCapture/)
  assert.match(screenSrc, /MusicAddModal/)
  assert.match(screenSrc, /悬浮内录识曲/)
  assert.match(screenSrc, /enableFloatingInternalRecognizer/)
})

test('internal audio capture service, native DSP engine, floating overlay, and background controller are properly wired', () => {
  const manifest = fs.readFileSync(
    path.join(mobileRoot, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  )
  assert.match(manifest, /android\.permission\.SYSTEM_ALERT_WINDOW/)
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE/)
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MEDIA_PROJECTION/)
  assert.match(manifest, /android\.permission\.FOREGROUND_SERVICE_MICROPHONE/)
  assert.match(manifest, /InternalAudioCaptureService/)
  assert.match(manifest, /android:foregroundServiceType="mediaProjection\|microphone"/)

  const serviceJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/InternalAudioCaptureService.java'
    ),
    'utf8'
  )
  assert.match(serviceJava, /AudioPlaybackCaptureConfiguration/)
  assert.match(serviceJava, /FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION/)
  assert.match(serviceJava, /FOREGROUND_SERVICE_TYPE_MICROPHONE/)
  assert.match(serviceJava, /createPlaybackCaptureTrack/)
  assert.match(serviceJava, /CHANNEL_IN_STEREO/)
  assert.match(serviceJava, /ACTION_START_MIC_ONLY/)
  assert.match(serviceJava, /MediaProjection\.Callback/)
  assert.match(serviceJava, /registerCallback/)

  const nativeEngineJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/NativeFingerprintEngine.java'
    ),
    'utf8'
  )
  assert.match(nativeEngineJava, /preprocessPcm16k/)
  assert.match(nativeEngineJava, /buildShazamFingerprint/)
  assert.match(nativeEngineJava, /buildNetEaseFingerprint/)
  assert.match(nativeEngineJava, /hyai_1\.2\.0_client_1\.0\.0/)

  const nativeClientJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/NativeRecognizerClient.java'
    ),
    'utf8'
  )
  assert.match(nativeClientJava, /interface\.music\.163\.com\/api\/music\/audio\/match/)
  assert.match(nativeClientJava, /amp\.shazam\.com\/discovery\/v5/)

  const overlayJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/FloatingRecognizerOverlay.java'
    ),
    'utf8'
  )
  assert.match(overlayJava, /TYPE_APPLICATION_OVERLAY/)
  assert.match(overlayJava, /openResult/)
  assert.match(overlayJava, /dismissPill/)

  const moduleJava = fs.readFileSync(
    path.join(
      mobileRoot,
      'android/app/src/main/java/com/lxnetease/music/mobile/recognizer/AudioRecognizerModule.java'
    ),
    'utf8'
  )
  assert.match(moduleJava, /public void requestInternalCapturePermission\(Promise promise\)/)
  assert.match(moduleJava, /MediaProjectionConfig\.createConfigForDefaultDisplay/)
  assert.match(moduleJava, /public void startInternalRecording\(Promise promise\)/)
  assert.match(moduleJava, /public void recognizeCurrentBuffer\(/)
  assert.match(moduleJava, /public void startNativeFloatingRecognition\(Promise promise\)/)
  assert.match(moduleJava, /public void startMicOnlyFloatingSession\(Promise promise\)/)
  assert.match(moduleJava, /triggerFloatingMicFallback/)
  assert.match(moduleJava, /Pcm16kResampler/)
  assert.match(moduleJava, /public void showFloatingOverlay\(Promise promise\)/)
  assert.match(moduleJava, /public void updateFloatingOverlayState\(/)
  assert.match(moduleJava, /audioRecognizerOverlayAction/)
  assert.match(moduleJava, /audioRecognizerNativeResult/)

  const homeSrc = fs.readFileSync(
    path.join(mobileRoot, 'src/screens/Home/index.tsx'),
    'utf8'
  )
  assert.match(homeSrc, /initFloatingRecognizerController/)

  const ctrl = loadModules({
    react: { useEffect: () => {}, useState: (init) => [typeof init === 'function' ? init() : init, () => {}] },
    '@/core/common': { setNavActiveId: () => {} },
    './fft': { decodePcm16LeBase64: () => new Float32Array(0) },
    './service': { RECOGNITION_STAGE_MS: [3000], recognizePcmDualEngine: async () => ({ tracks: [], attempts: [] }) },
    './history': { recordRecognitionHistory: async () => {} },
    '@/utils/nativeModules/audioRecognizer': {
      bringAppToFront: async () => true,
      captureAudioSnapshot: async () => ({ pcmBase64: '', sampleRate: 16000, durationMs: 0, sampleCount: 0 }),
      checkOverlayPermission: async () => true,
      getInternalCaptureCapabilities: async () => ({
        supported: true,
        hasOverlayPermission: true,
        isProjectionActive: false,
        isServiceActive: false,
        isMicOnlyMode: false,
        isOverlayVisible: false,
        isFloatingListening: false,
        nativeEngineSupported: true,
        sdkInt: 35,
      }),
      getLastNativeResult: async () => null,
      isNativeRecognizerEngineSupported: () => true,
      openOverlayPermissionSettings: async () => true,
      requestInternalCapturePermission: async () => ({ granted: true, active: true }),
      setNativeFloatingEngineMode: () => {},
      showFloatingOverlay: async () => true,
      startAudioCapture: async () => ({ sampleRate: 16000, recording: true }),
      startMicOnlyFloatingSession: async () => ({ granted: true, active: false, serviceActive: true, micOnly: true }),
      startNativeFloatingRecognition: async () => true,
      stopAudioCapture: async () => ({ sampleRate: 16000, sampleCount: 0, durationMs: 0 }),
      stopInternalCaptureSession: async () => true,
      stopNativeFloatingRecognition: async () => true,
      subscribeAudioLevel: () => () => {},
      subscribeFloatingState: () => () => {},
      subscribeNativeResult: () => () => {},
      subscribeOverlayAction: () => () => {},
      subscribeProjectionState: () => () => {},
      updateFloatingOverlayState: async () => true,
    },
  })('src/core/songRecognizer/floatingController.ts')

  const silentReason = ctrl.buildInternalNoMatchReason(0.0005)
  assert.match(silentReason.title, /未检测到内录声音/)
  const normalReason = ctrl.buildInternalNoMatchReason(0.25)
  assert.match(normalReason.title, /未能识别/)
})
