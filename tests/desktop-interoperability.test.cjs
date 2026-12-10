const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { loadModules } = require('./helpers.cjs')
const plain = value => JSON.parse(JSON.stringify(value))

const desktopProtocolPath = path.resolve(__dirname, '../../src/main/modules/cloudSync/protocol.ts')

test('Actual desktop and Android engines exchange revisions and resolve divergent edits', async (t) => {
  if (!fs.existsSync(desktopProtocolPath)) {
    t.skip('Sibling desktop repository not present in standalone mobile checkout')
    return
  }
  const load = loadModules({ './platform': { sha256: value => require('crypto-js/sha256')(value).toString(), uuid: crypto.randomUUID, byteLength: value => Buffer.byteLength(value) } })
  const mobile = load('src/core/cloudSync/protocol.ts')
  const desktop = load('../src/main/modules/cloudSync/protocol.ts')
  const MobileEngine = load('src/core/cloudSync/engine.ts').CloudEngine
  const DesktopEngine = load('../src/main/modules/cloudSync/engine.ts').CloudEngine
  const { normalizeCloudData } = load('src/core/cloudSync/data.ts')
  const records = new Map()
  const header = revision => { const { data, ...rest } = revision; return { ...rest, fileId: rest.id } }
  const transport = {
    list: async () => [...records.values()].map(header),
    read: async head => mobile.parseRevision(JSON.stringify(records.get(head.id)), head),
    write: async revision => {
      desktop.parseRevision(JSON.stringify(revision), header(revision))
      records.set(revision.id, plain(revision))
    },
  }
  const example = require('./cloud-sync-v1.example.json')
  function client(Engine, name) {
    const state = { data: normalizeCloudData(example.data), backups: [] }
    state.engine = new Engine({
      transport, journal: { base: null, pending: null, lastSync: 0 }, persist() {},
      local: async () => plain(state.data), apply: async (data, expected) => { assert.equal(desktop.cloudHash(state.data), expected); state.data = plain(data) },
      backup: data => { state.backups.push(plain(data)) }, guard() {}, device: () => ({ id: crypto.randomUUID(), name }),
    })
    return state
  }
  const pc = client(DesktopEngine, '电脑'), phone = client(MobileEngine, '手机')
  await pc.engine.sync(); await phone.engine.sync()
  phone.data.dislike = 'mobile edit'; await phone.engine.sync(); await pc.engine.sync()
  assert.equal(pc.data.dislike, 'mobile edit')
  pc.data.dislike = 'desktop edit'; phone.data.dislike = 'phone concurrent'
  await pc.engine.sync(); await phone.engine.sync()
  assert.ok(phone.engine.conflict)
  await phone.engine.resolve(phone.engine.conflict.token, 'local')
  await pc.engine.sync()
  assert.equal(mobile.cloudHash(phone.data), desktop.cloudHash(pc.data))
  assert.ok(pc.backups.length >= 2)
})
