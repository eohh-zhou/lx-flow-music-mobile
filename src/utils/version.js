import { httpGet } from '@/utils/request'
import { author, name } from '../../package.json'
import { downloadFile, stopDownload, temporaryDirectoryPath, unlink } from '@/utils/fs'
import { getSupportedAbis, installApk } from '@/utils/nativeModules/utils'
import { APP_PROVIDER_NAME } from '@/config/constant'

const abis = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86', 'universal']
const REPO_OWNER = author?.name || 'eohh-zhou'
const REPO_NAME = name || 'lx-flow-music-mobile'

export const REPOSITORY_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`
export const RELEASES_URL = `${REPOSITORY_URL}/releases`

const address = [
  [
    `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/main/publish/version.json`,
    'direct',
  ],
  [
    `https://cdn.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}@main/publish/version.json`,
    'direct',
  ],
  [
    `https://fastly.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}@main/publish/version.json`,
    'direct',
  ],
  [
    `https://gcore.jsdelivr.net/gh/${REPO_OWNER}/${REPO_NAME}@main/publish/version.json`,
    'direct',
  ],
  [
    `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`,
    'github_release',
  ],
]

const parseJsonBody = (body) => {
  if (typeof body === 'string') return JSON.parse(body)
  return body
}

const request = async (url, retryNum = 0, headers = {}) => {
  return new Promise((resolve, reject) => {
    httpGet(
      url,
      {
        timeout: 10000,
        headers,
      },
      (err, resp, body) => {
        if (err || !resp || resp.statusCode != 200) {
          ++retryNum >= 2
            ? reject(err || new Error(String(resp?.statusMessage || resp?.statusCode || 'network_error')))
            : request(url, retryNum, headers).then(resolve).catch(reject)
        } else resolve(body)
      }
    )
  })
}

const getDirectInfo = async (url) => {
  return request(url).then((raw) => {
    const info = parseJsonBody(raw)
    if (!info || info.version == null) throw new Error('failed')
    return {
      version: String(info.version).replace(/^v/i, ''),
      desc: typeof info.desc === 'string' ? info.desc : '',
      history: Array.isArray(info.history) ? info.history : [],
    }
  })
}

const getGithubReleaseInfo = async (url) => {
  return request(url, 0, { Accept: 'application/vnd.github+json' }).then((raw) => {
    const info = parseJsonBody(raw)
    const tag = typeof info?.tag_name === 'string' ? info.tag_name.replace(/^v/i, '') : ''
    if (!tag) throw new Error('failed')
    return {
      version: tag,
      desc: typeof info.body === 'string' ? info.body : '',
      history: [],
    }
  })
}

export const getVersionInfo = async (index = 0) => {
  const [url, source] = address[index]
  let promise
  switch (source) {
    case 'direct':
      promise = getDirectInfo(url)
      break
    case 'github_release':
      promise = getGithubReleaseInfo(url)
      break
    default:
      promise = getDirectInfo(url)
      break
  }

  return promise.catch(async (err) => {
    index++
    if (index >= address.length) throw err
    return getVersionInfo(index)
  })
}

export const getTargetAbi = async () => {
  const supportedAbis = await getSupportedAbis()
  for (const abi of abis) {
    if (supportedAbis.includes(abi)) return abi
  }
  return abis[abis.length - 1]
}

export const getApkDownloadUrl = (version, abi) => {
  const cleanVersion = String(version).replace(/^v/i, '')
  return `${RELEASES_URL}/download/v${cleanVersion}/${REPO_NAME}-v${cleanVersion}-${abi}.apk`
}

let downloadJobId = null
const noop = (total, download) => {}
let apkSavePath

const downloadApkUrl = async (url, savePath, onDownload) => {
  if (downloadJobId) {
    stopDownload(downloadJobId)
    downloadJobId = null
  }
  await unlink(savePath).catch(() => {})

  const { jobId, promise } = downloadFile(url, savePath, {
    progressInterval: 500,
    connectionTimeout: 20000,
    readTimeout: 30000,
    begin({ contentLength }) {
      onDownload(contentLength > 0 ? contentLength : 0, 0)
    },
    progress({ contentLength, bytesWritten }) {
      onDownload(contentLength > 0 ? contentLength : bytesWritten, bytesWritten)
    },
  })
  downloadJobId = jobId
  try {
    const res = await promise
    if (!res || res.statusCode < 200 || res.statusCode >= 300 || !res.bytesWritten) {
      await unlink(savePath).catch(() => {})
      const error = new Error(`HTTP ${res?.statusCode || 'unknown'}`)
      error.statusCode = res?.statusCode
      throw error
    }
    return res
  } finally {
    if (downloadJobId === jobId) downloadJobId = null
  }
}

export const downloadNewVersion = async (version, onDownload = noop) => {
  const abi = await getTargetAbi()
  const savePath = `${temporaryDirectoryPath}/${REPO_NAME}.apk`
  const primaryUrl = getApkDownloadUrl(version, abi)

  try {
    await downloadApkUrl(primaryUrl, savePath, onDownload)
  } catch (err) {
    // Fall back to universal APK when an architecture-specific asset is not published.
    if (abi !== 'universal' && err?.statusCode === 404) {
      await downloadApkUrl(getApkDownloadUrl(version, 'universal'), savePath, onDownload)
    } else {
      throw err
    }
  }

  apkSavePath = savePath
  return updateApp()
}

export const updateApp = async () => {
  if (!apkSavePath) throw new Error('apk Save Path is null')
  await installApk(apkSavePath, APP_PROVIDER_NAME)
}
