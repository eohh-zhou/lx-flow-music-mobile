const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadModules } = require('./helpers.cjs')

test('A failed atomic library write leaves the previous metadata and chunked songs readable', async () => {
  let database = new Map(), fail = false, calls = 0
  const storage = {
    getItem: async key => database.get(key) ?? null,
    multiGet: async keys => keys.map(key => [key, database.get(key) ?? null]),
    multiSet: async entries => {
      calls++
      const transaction = new Map(database)
      for (const [key, value] of entries) transaction.set(key, value)
      if (fail) throw new Error('SQLITE_FULL')
      database = transaction
    },
    multiRemove: () => { throw new Error('Must not remove before committing') },
  }
  const { saveDataAtomic, getData } = loadModules({ '@react-native-async-storage/async-storage': storage, '@/utils/log': { log: console } })('src/plugins/storage.ts')
  const old = '歌'.repeat(600000)
  await saveDataAtomic([['list', old], ['metadata', ['original']]])
  fail = true
  await assert.rejects(saveDataAtomic([['list', 'replacement'], ['metadata', ['new']]]), /SQLITE_FULL/)
  assert.equal(await getData('list'), old)
  assert.equal(JSON.stringify(await getData('metadata')), '["original"]')
  fail = false
  await saveDataAtomic([['list', 'replacement'], ['metadata', ['new']]])
  assert.equal(await getData('list'), 'replacement')
  assert.equal(JSON.stringify(await getData('metadata')), '["new"]')
  assert.equal(calls, 3)
})

test('Listening time counts elapsed playback, excludes pauses, seeks, track changes and stale samples', () => {
  const { listeningDelta, listeningHours } = loadModules()('src/core/player/listeningMetrics.ts')
  const start = { time: 1000, position: 10, id: 'one', playing: true, rate: 1 }
  const current = { ...start, time: 6000, position: 15 }
  assert.equal(listeningDelta(start, current), 5)
  assert.equal(listeningDelta(null, current), 0)
  for (const patch of [{ playing: false }, { id: 'two' }, { position: 100 }, { position: 1 }, { time: 100000 }]) {
    assert.equal(listeningDelta(start, { ...current, ...patch }), 0)
  }
  assert.equal(listeningDelta({ ...start, playing: false }, current), 0)
  assert.equal(listeningDelta(start, { ...current, rate: 2, position: 20 }), 5)
  assert.equal(listeningHours(5400), '1.5')
  assert.equal(listeningHours(0), '0.0')
  assert.equal(listeningHours(30), '<0.1')
})

test('Listening is recorded with the screen off, without UI progress events', async () => {
  const backgroundTimers = [], timers = [], app = {}, state = {}
  let clock = new Date('2026-10-22T12:00:00Z').getTime(), position = 0
  const player = { isPlay: true, playRate: 1, musicInfo: { id: 'test', name: 'Test', singer: 'Artist' } }
  const saved = []
  const api = loadModules({
    'react-native': { AppState: { addEventListener() {} } },
    'react-native-background-timer': { setInterval: fn => { backgroundTimers.push(fn); return 1 } },
    '@/store/player/state': player,
    '@/plugins/player': { getPosition: async () => position },
    '@/plugins/storage': { getData: async () => null, saveDataAtomic: async entries => saved.push(JSON.parse(JSON.stringify(entries))) },
  }, {
    Date: class extends Date { static now() { return clock } },
    setInterval: fn => { timers.push(fn) },
    global: { state_event: { on: (name, fn) => { state[name] = fn } }, app_event: { on: (name, fn) => { app[name] = fn } } },
  })('src/core/player/listeningStats.ts')
  await api.initListeningStats()
  const tick = async () => { backgroundTimers[0](); await new Promise(resolve => setImmediate(resolve)) }
  await tick()
  clock += 5000; position += 5; await tick()
  clock += 5000; position += 5; await tick()
  assert.equal(Object.values(api.getListeningStats())[0].seconds, 10)
  player.isPlay = false; app.pause()
  clock += 30000; await tick()
  player.isPlay = true; await tick()
  clock += 5000; position += 5; await tick()
  assert.equal(Object.values(api.getListeningStats())[0].seconds, 15)
  timers[0](); await new Promise(resolve => setImmediate(resolve))
  assert.equal(Object.values(saved.at(-1)[0][1])[0].seconds, 15)
})
