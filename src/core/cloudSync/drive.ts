import { NativeModules } from 'react-native'
import type { CloudHead, CloudRevision } from './types'
import { CLOUD_MAX_BYTES, CLOUD_PROTOCOL, CLOUD_VERSION } from './types'
import { parseRevision, validateHeader } from './protocol'
import { byteLength } from './platform'

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable'
const native = NativeModules.FlowDrive
let accessToken = ''
let expectedAccount = ''
let verifiedToken = ''
export function setDriveAccount(account: string) { expectedAccount = account; accessToken = ''; verifiedToken = '' }

async function authorize(interactive = false) {
  accessToken = await native.authorize(interactive)
  return accessToken
}

async function request(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  if (!/^https:\/\/www\.googleapis\.com\/(?:drive\/v3\/|upload\/drive\/v3\/)/.test(url)) throw new Error('invalid_endpoint')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 45000)
  try {
    const token = accessToken || await authorize()
    // A refreshed token may belong to a different device account. Check the
    // token itself before reading or writing the private folder, even if the
    // account was already checked earlier in the synchronization operation.
    if (expectedAccount && verifiedToken !== token && !url.startsWith(`${API}/about?`)) {
      const identityResponse = await fetch(`${API}/about?fields=user(permissionId)`, { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
      if (!identityResponse.ok) throw new Error(identityResponse.status === 401 ? 'auth_required' : `http_${identityResponse.status}`)
      const identity = await json(identityResponse)
      if (String(identity.user?.permissionId || '') !== expectedAccount) throw new Error('account_changed')
      verifiedToken = token
    }
    const response = await fetch(url, { ...init, signal: controller.signal, headers: { ...init.headers, Authorization: `Bearer ${token}` } })
    if (response.status === 401 && retry) {
      await native.clearToken(token)
      accessToken = ''
      verifiedToken = ''
      return await request(url, init, false)
    }
    if (!response.ok) throw new Error(response.status === 401 ? 'auth_required' : `http_${response.status}`)
    return response
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new Error('timeout')
    throw error
  } finally { clearTimeout(timeout) }
}
async function readText(response: Response) {
  if (Number(response.headers.get('content-length')) > CLOUD_MAX_BYTES) throw new Error('too_large')
  const text = await response.text()
  if (byteLength(text) > CLOUD_MAX_BYTES) throw new Error('too_large')
  return text
}
const json = async (response: Response) => JSON.parse(await readText(response))

async function account() {
  const result = await json(await request(`${API}/about?fields=user(emailAddress,permissionId)`))
  if (!result.user?.permissionId || !result.user?.emailAddress) throw new Error('invalid_account')
  if (String(result.user.permissionId) === expectedAccount) verifiedToken = accessToken
  return { id: String(result.user.permissionId), email: String(result.user.emailAddress) }
}
export async function connectDrive() {
  await authorize(true)
  return account()
}
async function checkAccount() {
  const current = await account()
  if (!expectedAccount || current.id !== expectedAccount) throw new Error('account_changed')
}

export const drive = {
  async list(): Promise<CloudHead[]> {
    await checkAccount()
    const result: CloudHead[] = []
    let page = ''
    const seen = new Set<string>()
    do {
      if (seen.has(page)) throw new Error('invalid_data')
      seen.add(page)
      const query = `trashed = false and appProperties has { key='protocol' and value='${CLOUD_PROTOCOL}' }`
      const url = `${API}/files?spaces=appDataFolder&pageSize=1000&q=${encodeURIComponent(query)}&fields=${encodeURIComponent('nextPageToken,incompleteSearch,files(id,appProperties)')}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`
      const data = await json(await request(url))
      if (data.incompleteSearch || !Array.isArray(data.files)) throw new Error('incomplete_history')
      for (const file of data.files) {
        const p = file.appProperties
        if (!p || !/^\d+$/.test(p.parentCount) || +p.parentCount > 20 || !file.id) throw new Error('invalid_data')
        const head: CloudHead = { protocol: p.protocol, version: +p.version as 1, id: p.id, hash: p.hash, deviceId: p.deviceId, deviceName: p.deviceName, createdAt: +p.createdAt, parents: Array.from({ length: +p.parentCount }, (_, i) => p[`p${i}`]), fileId: file.id }
        validateHeader(head)
        result.push(head)
        if (result.length > 2000) throw new Error('history_limit')
      }
      page = data.nextPageToken || ''
    } while (page)
    return result
  },
  async read(head: CloudHead) {
    return parseRevision(await readText(await request(`${API}/files/${encodeURIComponent(head.fileId)}?alt=media`)), head)
  },
  async write(revision: CloudRevision) {
    validateHeader(revision)
    const body = JSON.stringify(revision)
    if (byteLength(body) > CLOUD_MAX_BYTES) throw new Error('too_large')
    const properties: Record<string, string> = { protocol: CLOUD_PROTOCOL, version: String(CLOUD_VERSION), id: revision.id, hash: revision.hash, deviceId: revision.deviceId, deviceName: revision.deviceName, createdAt: String(revision.createdAt), parentCount: String(revision.parents.length) }
    revision.parents.forEach((p, i) => { properties[`p${i}`] = p })
    const metadata = { name: `lx-flow-sync-v1-${revision.id}.json`, mimeType: 'application/json', parents: ['appDataFolder'], appProperties: properties }
    const response = await request(UPLOAD, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/json', 'X-Upload-Content-Length': String(byteLength(body)) }, body: JSON.stringify(metadata) })
    const location = response.headers.get('location')
    if (!location?.startsWith('https://www.googleapis.com/upload/drive/v3/files?')) throw new Error('invalid_endpoint')
    await request(location, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })
  },
}
