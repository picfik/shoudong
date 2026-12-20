import {
  exportDatabaseSnapshot,
  inspectDatabaseSnapshot,
  mergeRemoteDatabase
} from './storage'

const OSS_OBJECT_URL =
  'https://shoudong1.oss-cn-hangzhou.aliyuncs.com/trades.sqlite'

interface RemoteDatabase {
  bytes: Uint8Array
}

async function readRemoteDatabase(): Promise<RemoteDatabase> {
  const response = await fetch(OSS_OBJECT_URL, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' }
  })
  if (!response.ok) {
    throw new Error(
      `无法拉取 OSS 数据库（HTTP ${response.status}）`
    )
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer())
  }
}

async function writeRemoteDatabase(bytes: Uint8Array): Promise<void> {
  const body = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(body).set(bytes)
  const response = await fetch(OSS_OBJECT_URL, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/vnd.sqlite3',
      'Cache-Control': 'no-cache'
    },
    body,
    cache: 'no-store'
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(
      `无法上传 OSS 数据库（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
    )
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

export async function syncDatabaseWithOSS(): Promise<number> {
  const remote = await readRemoteDatabase()
  const [remoteSnapshot, mergedSnapshot] = await Promise.all([
    inspectDatabaseSnapshot(remote.bytes),
    mergeRemoteDatabase(remote.bytes)
  ])

  if (snapshotKey(remoteSnapshot) === snapshotKey(mergedSnapshot)) {
    return mergedSnapshot.trades.length
  }

  const current = await exportDatabaseSnapshot()
  await writeRemoteDatabase(current.bytes)
  return current.trades.length
}
