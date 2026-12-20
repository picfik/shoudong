import {
  exportDatabaseSnapshot,
  inspectDatabaseSnapshot,
  mergeRemoteDatabase
} from './storage'

const TOKEN_KEY = 'shoudong-github-sync-token-v1'
const CONTENTS_URL =
  'https://api.github.com/repos/picfik/shoudong/contents/public/trades.sqlite'
const BRANCH = 'main'

interface RemoteFile {
  bytes: Uint8Array
  sha: string
}

export function getGitHubToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

export function setGitHubToken(token: string): void {
  const normalized = token.trim()
  if (normalized) {
    localStorage.setItem(TOKEN_KEY, normalized)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

async function readRemoteFile(token: string): Promise<RemoteFile> {
  const response = await fetch(`${CONTENTS_URL}?ref=${BRANCH}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    },
    cache: 'no-store'
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(
      `无法读取 GitHub 数据库（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
    )
  }

  const file: unknown = await response.json()
  if (
    typeof file !== 'object' ||
    file === null ||
    !('content' in file) ||
    typeof file.content !== 'string' ||
    !('sha' in file) ||
    typeof file.sha !== 'string'
  ) {
    throw new Error('GitHub 返回的数据库文件信息格式无效')
  }

  const binary = atob(file.content.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return { bytes, sha: file.sha }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    for (const byte of chunk) binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

async function writeRemoteFile(
  token: string,
  sha: string,
  bytes: Uint8Array
): Promise<void> {
  const response = await fetch(CONTENTS_URL, {
    method: 'PUT',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: JSON.stringify({
      message: 'Sync ETF trade database',
      content: encodeBase64(bytes),
      sha,
      branch: BRANCH
    })
  })
  if (!response.ok) {
    const detail = await response.text()
    const error = new Error(
      `无法上传 GitHub 数据库（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
    )
    if (
      response.status === 409 ||
      (response.status === 422 && /sha/i.test(detail))
    ) {
      Object.assign(error, { conflict: true })
    }
    throw error
  }
}

function snapshotKey(snapshot: {
  trades: unknown[]
  deletedTradeIds: string[]
}): string {
  return JSON.stringify({
    trades: snapshot.trades,
    deletedTradeIds: [...snapshot.deletedTradeIds].sort()
  })
}

export async function syncDatabaseWithGitHub(): Promise<number> {
  const token = getGitHubToken()
  if (!token) throw new Error('请先设置 GitHub 访问令牌')

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remote = await readRemoteFile(token)
    const [remoteSnapshot, mergedSnapshot] = await Promise.all([
      inspectDatabaseSnapshot(remote.bytes),
      mergeRemoteDatabase(remote.bytes)
    ])
    if (snapshotKey(remoteSnapshot) === snapshotKey(mergedSnapshot)) {
      return mergedSnapshot.trades.length
    }

    try {
      const current = await exportDatabaseSnapshot()
      await writeRemoteFile(token, remote.sha, current.bytes)
      return current.trades.length
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('conflict' in error) ||
        error.conflict !== true ||
        attempt === 2
      ) {
        throw error
      }
    }
  }
  throw new Error('GitHub 数据库同步重试次数已用尽')
}
