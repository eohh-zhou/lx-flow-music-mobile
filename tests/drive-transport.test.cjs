const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { loadModules } = require('./helpers.cjs')
const mockPlatform = { sha256: text => require('crypto-js/sha256')(text).toString(), uuid: crypto.randomUUID, byteLength: text => Buffer.byteLength(text) }
const response = (data, status = 200, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => typeof data === 'string' ? data : JSON.stringify(data) })
function setup(handler) {
  const calls = [], auth = [], cleared = []
  const load = loadModules({ './platform': mockPlatform, 'react-native': { NativeModules: { FlowDrive: { authorize: async interactive => { auth.push(interactive); return `token-${auth.length}` }, clearToken: async token => cleared.push(token) } } } }, { fetch: async (url, options) => { calls.push([url, options]); return handler(url, options, calls.length) } })
  const api = load('src/core/cloudSync/drive.ts')
  api.setDriveAccount('account-one')
  return { ...api, calls, auth, cleared, load }
}
const user = { user: { permissionId: 'account-one', emailAddress: 'test@example.com' } }

test('Drive traverses empty pages and refreshes an expired token once', async () => {
  let attempts = 0
  const api = setup(url => {
    if (url.includes('/about?')) return response(user)
    if (++attempts === 1) return response({}, 401)
    if (url.includes('pageToken=next')) return response({ files: [] })
    return response({ files: [], nextPageToken: 'next' })
  })
  assert.equal((await api.drive.list()).length, 0)
  assert.equal(api.calls.length, 5)
  assert.deepEqual(api.cleared, ['token-1'])
  assert.deepEqual(api.auth, [false, false])
  assert.equal(api.calls.at(-1)[1].headers.Authorization, 'Bearer token-2')
})

test('A changed Google account stops before any list or upload request', async () => {
  const api = setup(() => response({ user: { permissionId: 'different-account', emailAddress: 'other@example.com' } }))
  await assert.rejects(api.drive.list(), /account_changed/)
  assert.equal(api.calls.length, 1)
})

test('Drive rejects incomplete history, repeating page tokens and oversized bodies', async () => {
  for (const payload of [{ files: [], incompleteSearch: true }, { files: [], nextPageToken: 'repeats' }]) {
    const api = setup(url => response(url.includes('/about?') ? user : payload))
    await assert.rejects(api.drive.list(), /incomplete_history|invalid_data/)
  }
  const api = setup(() => response(user, 200, { 'content-length': String(21 * 1024 * 1024) }))
  await assert.rejects(api.drive.list(), /too_large/)
})

test('Resumable uploads only send tokens and snapshots to the Google API host', async () => {
  for (const location of ['https://attacker.example/upload', 'https://www.googleapis.com.attacker.example/upload/drive/v3/files?x=1']) {
    const api = setup(url => url.includes('/about?') ? response(user) : response({}, 200, { location }))
    const { createRevision } = api.load('src/core/cloudSync/protocol.ts')
    const rev = createRevision({ lists: { defaultList: [], loveList: [], userList: [] }, dislike: '' }, [], crypto.randomUUID(), 'Phone')
    await assert.rejects(api.drive.write(rev), /invalid_endpoint/)
    assert.equal(api.calls.length, 2)
  }
  const api = setup((url, init) => url.includes('/about?') ? response(user) : response({}, 200, init.method === 'POST' ? { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test' } : {}))
  const { createRevision } = api.load('src/core/cloudSync/protocol.ts')
  const rev = createRevision({ lists: { defaultList: [], loveList: [], userList: [] }, dislike: '' }, [], crypto.randomUUID(), 'Phone')
  await api.drive.write(rev)
  assert.equal(api.calls.length, 3)
  assert.deepEqual(JSON.parse(api.calls[1][1].body).parents, ['appDataFolder'])
  assert.equal(JSON.parse(api.calls[2][1].body).hash, rev.hash)
})

test('An account switch during token refresh cannot upload to the other account', async () => {
  const api = setup((url, init) => {
    if (url.includes('/about?')) return response(init.headers.Authorization === 'Bearer token-1' ? user : { user: { permissionId: 'other-account' } })
    return response({}, 401)
  })
  const { createRevision } = api.load('src/core/cloudSync/protocol.ts')
  const rev = createRevision({ lists: { defaultList: [], loveList: [], userList: [] }, dislike: '' }, [], crypto.randomUUID(), 'Phone')
  await assert.rejects(api.drive.write(rev), /account_changed/)
  assert.equal(api.calls.filter(([, init]) => init.method === 'POST').length, 1)
  assert.equal(api.calls.filter(([, init]) => init.method === 'PUT').length, 0)
})
