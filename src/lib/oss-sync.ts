import {
  createEmptyDatabase,
  parseJsonDatabase,
  serializeJsonDatabase,
  type JsonDatabase
} from './database'
import { getLocalDatabase, mergeRemoteDatabase } from './storage'

const OSS_OBJECT_URL =
  'https://shoudong1.oss-cn-hangzhou.aliyuncs.com/trades.json'

async function readRemoteDatabase(): Promise<JsonDatabase> {
  const response = await fetch(OSS_OBJECT_URL, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' }
  })
  if (response.status === 404) return createEmptyDatabase()
  if (!response.ok) {
    throw new Error(`无法拉取 OSS 数据库（HTTP ${response.status}）`)
  }
  return parseJsonDatabase(await response.text())
}

async function writeRemoteDatabase(database: JsonDatabase): Promise<void> {
  const response = await fetch(OSS_OBJECT_URL, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache'
    },
    body: serializeJsonDatabase(database),
    cache: 'no-store'
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(
      `无法上传 OSS 数据库（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
    )
  }
}

/** On page open: merge remote into local, upload if local has newer data. */
export async function syncDatabaseWithOSS(): Promise<number> {
  const remote = await readRemoteDatabase()
  await mergeRemoteDatabase(remote)
  const local = await getLocalDatabase()
  if (serializeJsonDatabase(remote) !== serializeJsonDatabase(local)) {
    await writeRemoteDatabase(local)
  }
  return local.trades.length
}

/** On save/delete: merge any remote changes first, then upload the result. */
export async function pushDatabaseToOSS(): Promise<number> {
  const remote = await readRemoteDatabase()
  const merged = await mergeRemoteDatabase(remote)
  await writeRemoteDatabase(merged)
  return merged.trades.length
}
