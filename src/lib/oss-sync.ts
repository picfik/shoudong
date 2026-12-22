import {
  createEmptyDatabase,
  ledgerDatabasesEqual,
  parseLegacyJsonDatabase,
  type LedgerDatabase
} from './database'
import { mergeRemoteDatabase } from './storage'
import {
  createSqliteFile,
  parseSqliteFileWithVersion
} from './sqlite-database'

const OSS_OBJECT_URL =
  'https://shoudong1.oss-cn-hangzhou.aliyuncs.com/trades.sqlite'
const LEGACY_OSS_OBJECT_URL =
  'https://shoudong1.oss-cn-hangzhou.aliyuncs.com/trades.json'

type RemoteDatabase = {
  database: LedgerDatabase
  isCurrentSqlite: boolean
}

async function fetchObject(url: string): Promise<Response> {
  return fetch(url, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' }
  })
}

async function readRemoteDatabase(): Promise<RemoteDatabase> {
  const response = await fetchObject(OSS_OBJECT_URL)
  if (response.status === 404) {
    const legacyResponse = await fetchObject(LEGACY_OSS_OBJECT_URL)
    if (legacyResponse.status === 404) {
      return { database: createEmptyDatabase(), isCurrentSqlite: false }
    }
    if (!legacyResponse.ok) {
      throw new Error(
        `无法迁移 OSS 旧数据库（HTTP ${legacyResponse.status}）`
      )
    }
    return {
      database: parseLegacyJsonDatabase(await legacyResponse.text()),
      isCurrentSqlite: false
    }
  }
  if (!response.ok) {
    throw new Error(`无法拉取 OSS SQLite 数据库（HTTP ${response.status}）`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const parsed = await parseSqliteFileWithVersion(bytes)
  return {
    database: parsed.database,
    isCurrentSqlite: parsed.schemaVersion === 3
  }
}

async function writeRemoteDatabase(database: LedgerDatabase): Promise<void> {
  const bytes = await createSqliteFile(database)
  const response = await fetch(OSS_OBJECT_URL, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/vnd.sqlite3',
      'Cache-Control': 'no-cache'
    },
    body: bytes.buffer as ArrayBuffer,
    cache: 'no-store'
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(
      `无法上传 OSS SQLite 数据库（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
    )
  }
}

/** Polls OSS, merges changes into the local SQLite file, and migrates legacy JSON. */
export async function syncDatabaseWithOSS(): Promise<{
  database: LedgerDatabase
  changed: boolean
}> {
  const remote = await readRemoteDatabase()
  const result = await mergeRemoteDatabase(remote.database)
  if (
    !remote.isCurrentSqlite ||
    !ledgerDatabasesEqual(remote.database, result.database)
  ) {
    await writeRemoteDatabase(result.database)
  }
  return result
}

/** Merges the latest OSS snapshot with local changes, then uploads the result. */
export async function pushDatabaseToOSS(): Promise<{
  database: LedgerDatabase
  changed: boolean
}> {
  const remote = await readRemoteDatabase()
  const result = await mergeRemoteDatabase(remote.database)
  await writeRemoteDatabase(result.database)
  return result
}
