const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const crypto = require('node:crypto')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const plain = value => JSON.parse(JSON.stringify(value))

function loader(mocks = {}) {
  const cache = new Map()
  const load = file => {
    file = path.resolve(root, file)
    if (Object.hasOwn(mocks, file)) return mocks[file]
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }; cache.set(file, module)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
    vm.runInNewContext(code, { module, exports: module.exports, Buffer, console, process, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, require(name) {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      if (name.startsWith('node:')) return require(name)
      let target = name.startsWith('@/') ? path.join(root, 'src', name.slice(2)) : name.startsWith('@common/') ? path.join(root, 'src/common', name.slice(8)) : name.startsWith('@main/') ? path.join(root, 'src/main', name.slice(6)) : name.startsWith('.') ? path.resolve(path.dirname(file), name) : null
      if (!target) throw new Error('Unexpected dependency: ' + name)
      if (Object.hasOwn(mocks, target)) return mocks[target]
      if (fs.existsSync(target + '.ts')) target += '.ts'
      else if (fs.existsSync(path.join(target, 'index.ts'))) target = path.join(target, 'index.ts')
      return load(target)
    } }, { filename: file })
    return module.exports
  }
  return load
}
const load = loader({ [path.join(root, 'src/core/cloudSync/platform')]: { sha256: text => require('crypto-js/sha256')(text).toString(), uuid: crypto.randomUUID, byteLength: text => Buffer.byteLength(text, 'utf8') } })
const { normalizeCloudData, preserveLocalTracks, canonicalCloudJSON } = load('src/core/cloudSync/data.ts')
const { createRevision, cloudHash, revisionHeads, parseRevision, decideSync } = load('src/core/cloudSync/protocol.ts')
const { CloudEngine } = load('src/core/cloudSync/engine.ts')
const device = { id: '11111111-1111-4111-8111-111111111111', name: 'Test desktop' }
const song = (id = '1') => ({ id: 'tx_' + id, source: 'tx', name: '曲 ' + id, singer: '歌手', interval: '03:00', meta: { songId: id, albumName: '专辑', strMediaMid: id, qualitys: [{ type: '128k', size: null }], _qualitys: { '128k': { size: null } } } })
const data = (id = '1') => normalizeCloudData({ lists: { defaultList: [song(id)], loveList: [], userList: [] }, dislike: '' })
const revision = (value, parents = []) => createRevision(value, parents, device.id, device.name)
const header = rev => { const { data, ...rest } = plain(rev); return { ...rest, fileId: rev.id } }

function transport() {
  const records = new Map()
  return {
    records, writes: 0, failAfterWrite: false,
    async list() { return [...records.values()].map(header) },
    async read(head) { const value = records.get(head.id); return parseRevision(JSON.stringify(value), head) },
    async write(value) { this.writes++; records.set(value.id, plain(value)); if (this.failAfterWrite) { this.failAfterWrite = false; throw new Error('network') } },
  }
}
function client(remote, value = data(), saved) {
  const h = { value: plain(value), backups: [], journal: saved ?? { base: null, pending: null, lastSync: 0 }, blocked: false }
  h.engine = new CloudEngine({
    transport: remote, journal: h.journal, persist: async next => { await Promise.resolve(); h.saved = plain(next) },
    local: async() => plain(h.value),
    apply: async(next, expected) => { if (cloudHash(h.value) != expected) throw new Error('local_changed'); h.value = plain(next) },
    backup: async current => { await Promise.resolve(); h.backups.push(plain(current)) }, guard: () => { if (h.blocked) throw new Error('lan_enabled') }, device: () => device,
  })
  return h
}

test('Portable projection strips paths, URLs and tokens, preserves order and all supported qualities', () => {
  const original = data()
  Object.assign(original.lists.defaultList[0].meta, { picUrl: 'https://private', lrcUrl: 'secret', toggleMusicInfo: { cookie: 'secret' }, token: 'secret' })
  original.lists.defaultList.push({ id: 'local', source: 'local', meta: { filePath: 'C:/private.mp3' } })
  original.lists.userList.push({ id: 'local-list', name: 'Local list', locationUpdateTime: 33, list: [original.lists.defaultList[1]] })
  const result = normalizeCloudData(original, true)
  assert.equal(result.lists.defaultList.length, 1)
  assert.equal(result.lists.userList[0].list.length, 0)
  assert.doesNotMatch(JSON.stringify(result), /private|secret|filePath|picUrl/)
  const restored = preserveLocalTracks(result, original.lists)
  assert.equal(restored.defaultList[1].id, 'local')
  assert.equal(restored.userList[0].list[0].id, 'local')
  assert.deepEqual(plain(normalizeCloudData({ lists: restored, dislike: '' }, true)), plain(result))
  for (const type of ['128k', '192k', '320k', 'flac', 'flac24bit', 'ape', 'wav']) {
    const sample = data(); sample.lists.defaultList[0].meta.qualitys = [{ type, size: '3MB' }]
    assert.equal(normalizeCloudData(sample).lists.defaultList[0].meta.qualitys[0].type, type)
  }
  assert.equal(normalizeCloudData({ ...data(), dislike: ' A @ B \na@b\n@ Singer\n\n' }).dislike, '@singer\na@b')
})

test('Canonical serialization is deterministic and rejects malformed, future, and tampered revisions', () => {
  assert.equal(canonicalCloudJSON({ z: 1, a: ['汉字', 1, null] }), '{"a":["汉字",1,null],"z":1}')
  const r = revision(data())
  assert.deepEqual(plain(parseRevision(JSON.stringify(r), header(r))), plain(r))
  for (const modify of [r => { r.version = 2 }, r => { r.data.dislike = 'changed' }, r => { r.data.secret = 'extra' }, r => { r.parents = [r.id] }, r => { r.data.lists.userList = [{ id: '__proto__', name: '', list: [] }] }]) {
    const broken = plain(r); modify(broken)
    assert.throws(() => parseRevision(JSON.stringify(broken), header(r)))
  }
  const duplicate = data(); duplicate.lists.defaultList.push(song())
  assert.throws(() => normalizeCloudData(duplicate), /invalid_data/)
})

test('Published mobile interoperability vector has a stable hash and validates as a v1 revision', () => {
  const example = JSON.parse(fs.readFileSync(path.join(root, 'tests/cloud-sync-v1.example.json'), 'utf8'))
  assert.equal(cloudHash(normalizeCloudData(example.data)), 'ef50a5697a8058a79de4e39c78f4f3a7c00bf2247ae8d62fb64216fd1d4a4369')
  assert.deepEqual(plain(parseRevision(JSON.stringify(example), header(example))), example)
})

test('DAG heads detect concurrent writes, missing ancestors, cycles and ID collisions', () => {
  const a = revision(data()); const b = revision(data('2'), [a.id]); const c = revision(data('3'), [a.id])
  assert.equal(revisionHeads([a, b, c].map(header)).length, 2)
  const merge = revision(data('2'), [b.id, c.id])
  assert.equal(revisionHeads([a, b, c, merge].map(header))[0].id, merge.id)
  assert.equal(revisionHeads([header(a), { ...header(a), fileId: 'duplicate-file' }]).length, 1)
  assert.throws(() => revisionHeads([header(b)]), /incomplete_history/)
  assert.throws(() => revisionHeads([header(a), { ...header(a), hash: '0'.repeat(64) }]), /invalid_data/)
  assert.throws(() => revisionHeads([{ ...header(a), parents: [b.id] }, header(b)]), /invalid_data/)
})

test('Sync decisions never choose a concurrent winner by device clock', () => {
  const a = revision(data()); const head = header(a)
  assert.equal(decideSync(data(), [], null), 'upload')
  assert.equal(decideSync(data(), [], { id: a.id, hash: a.hash }), 'missing')
  assert.equal(decideSync(data(), [head], null), 'equal')
  assert.equal(decideSync(data('2'), [head], null), 'conflict')
  assert.equal(decideSync(data('2'), [head], { id: a.id, hash: a.hash }), 'upload')
  assert.equal(decideSync(data(), [head, header(revision(data()))], { id: a.id, hash: a.hash }), 'conflict')
})

test('Two clients publish, pull, detect divergent local edits and resolve without deleting history', async() => {
  const remote = transport(); const desktop = client(remote)
  await desktop.engine.sync(); assert.equal(remote.writes, 1)
  await desktop.engine.sync(); assert.equal(remote.writes, 1)
  const phone = client(remote)
  await phone.engine.sync()
  phone.value = plain(data('2')); await phone.engine.sync()
  await desktop.engine.sync(); assert.deepEqual(desktop.value, plain(data('2')))
  assert.equal(desktop.backups.length, 1)
  desktop.value = plain(data('desktop')); phone.value = plain(data('phone'))
  await phone.engine.sync(); await desktop.engine.sync()
  assert.ok(desktop.engine.conflict)
  const previous = remote.records.size
  await desktop.engine.resolve(desktop.engine.conflict.token, 'local')
  assert.equal(remote.records.size, previous + 1)
  await phone.engine.sync(); assert.deepEqual(phone.value, desktop.value)
  assert.equal(desktop.engine.conflict, null)
})

test('First contact asks before replacing even an empty local library, and stale choices cannot overwrite edits', async() => {
  const remote = transport(); const first = client(remote); await first.engine.sync()
  const empty = normalizeCloudData({ lists: { defaultList: [], loveList: [], userList: [] }, dislike: '' })
  const other = client(remote, empty); await other.engine.sync()
  assert.ok(other.engine.conflict)
  const token = other.engine.conflict.token; other.value = plain(data('new-edit'))
  await assert.rejects(other.engine.resolve(token, 'local'), /conflict_changed/)
  assert.equal(remote.writes, 1)
  const chosen = other.engine.conflict.remote[0].id
  await other.engine.resolve(other.engine.conflict.token, chosen)
  assert.deepEqual(other.value, plain(data()))
  assert.deepEqual(other.backups[0], plain(data('new-edit')))
})

test('Uncertain uploads survive restarts and retry with the same revision ID', async() => {
  const remote = transport(); const first = client(remote)
  remote.failAfterWrite = true
  await assert.rejects(first.engine.sync(), /network/)
  assert.ok(first.saved.pending)
  const id = first.saved.pending.id
  const restarted = client(remote, first.value, first.saved)
  await restarted.engine.sync()
  assert.equal(remote.writes, 1)
  assert.equal(restarted.journal.base.id, id)
  assert.equal(restarted.journal.pending, null)
  assert.equal(remote.records.size, 1)
})

test('A local edit during download is rejected at commit and remains available for conflict resolution', async() => {
  const remote = transport(); const a = client(remote); await a.engine.sync()
  const b = client(remote); await b.engine.sync(); b.value = plain(data('remote')); await b.engine.sync()
  const read = remote.read.bind(remote)
  remote.read = async head => { const result = await read(head); a.value = plain(data('edited-during-download')); return result }
  const base = a.journal.base.id
  await assert.rejects(a.engine.sync(), /local_changed/)
  assert.equal(a.journal.base.id, base)
  assert.deepEqual(a.value, plain(data('edited-during-download')))
  remote.read = read; await a.engine.sync(); assert.ok(a.engine.conflict)
})

test('History restore appends a new revision and backs up current content; LAN guard prevents cloud writes', async() => {
  const remote = transport(); const a = client(remote); await a.engine.sync()
  const first = a.journal.base.id
  a.value = plain(data('new')); await a.engine.sync()
  await a.engine.loadHistory(); assert.equal(a.engine.history.length, 2)
  await a.engine.restore(first)
  assert.equal(remote.records.size, 3)
  assert.deepEqual(a.value, plain(data()))
  assert.deepEqual(a.backups[0], plain(data('new')))
  a.blocked = true; a.value = plain(data('blocked'))
  await assert.rejects(a.engine.sync(), /lan_enabled/)
  assert.equal(remote.writes, 3)
})

test('A second concurrent upload produces two heads and explicit conflict instead of last-writer wins', async() => {
  const remote = transport(); const a = client(remote); const b = client(remote)
  await a.engine.sync(); await b.engine.sync()
  a.value = plain(data('a')); b.value = plain(data('b'))
  const write = remote.write.bind(remote)
  let entered = 0; let release
  const both = new Promise(resolve => { release = resolve })
  remote.write = async r => { entered++; if (entered == 2) release(); await both; await write(r) }
  await Promise.all([a.engine.sync(), b.engine.sync()])
  assert.equal(revisionHeads(await remote.list()).length, 2)
  assert.ok(a.engine.conflict); assert.ok(b.engine.conflict)
  const before = remote.records.size
  remote.write = write
  await a.engine.resolve(a.engine.conflict.token, 'local')
  assert.equal(remote.records.size, before + 1)
  const head = revisionHeads(await remote.list())[0]
  assert.equal(head.parents.length, 2)
  await b.engine.sync(); assert.deepEqual(b.value, a.value)
})

test('Saving the outbox or local backup must succeed before upload or replacement', async() => {
  const remote = transport()
  const a = client(remote)
  a.engine.options.persist = () => { throw new Error('disk-full') }
  await assert.rejects(a.engine.sync(), /disk-full/)
  assert.equal(remote.writes, 0)
  const good = client(remote); await good.engine.sync()
  const pull = client(remote); await pull.engine.sync()
  good.value = plain(data('new')); await good.engine.sync()
  pull.engine.options.backup = () => { throw new Error('disk-full') }
  await assert.rejects(pull.engine.sync(), /disk-full/)
  assert.deepEqual(pull.value, plain(data()))
})

test('Async mobile persistence is awaited before uploading and before replacing local data', async () => {
  const remote = transport(); const a = client(remote)
  let persisted = false
  a.engine.options.persist = async next => { await new Promise(resolve => setTimeout(resolve, 10)); persisted = true; a.saved = plain(next) }
  const write = remote.write.bind(remote)
  remote.write = async revision => { assert.equal(persisted, true); await write(revision) }
  await a.engine.sync()
  const b = client(remote); await b.engine.sync()
  a.value = plain(data('change')); await a.engine.sync()
  let backedUp = false
  b.engine.options.backup = async () => { await new Promise(resolve => setTimeout(resolve, 10)); backedUp = true }
  const apply = b.engine.options.apply
  b.engine.options.apply = async (...args) => { assert.equal(backedUp, true); await apply(...args) }
  await b.engine.sync(); assert.deepEqual(b.value, a.value)
})

test('The library lock serializes editing and recovers after a failed operation', async () => {
  const { libraryTransaction, serializeLibraryMethods } = load('src/core/libraryLock.ts')
  const order = []
  class Events { async list_edit() { order.push('edit'); await new Promise(r => setTimeout(r, 10)); order.push('saved') } }
  const events = new Events(); serializeLibraryMethods(events, 'list_')
  await Promise.all([events.list_edit(), libraryTransaction(async () => order.push('cloud'))])
  assert.deepEqual(order, ['edit', 'saved', 'cloud'])
  await assert.rejects(libraryTransaction(async () => { throw Error('disk') }), /disk/)
  assert.equal(await libraryTransaction(async () => 42), 42)
})
