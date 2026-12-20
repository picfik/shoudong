import initSqlJs from 'sql.js'
import type { Database } from 'sql.js'
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import {
  deleteDatabaseTrade,
  mergeDatabaseTrades,
  mergeDatabaseSnapshots,
  readDeletedTradeIds,
  readDatabaseTrades,
  replaceDatabaseTrades,
  TRADE_SCHEMA
} from './database'
import { isTradeList, type Trade } from './portfolio'

const INDEXED_DB_NAME = 'shoudong-etf-sqlite'
const INDEXED_DB_VERSION = 1
const FILE_STORE = 'files'
const FILE_KEY = 'trades.sqlite'
const LEGACY_KEY = 'shoudong-etf-trades-v1'
const SQLITE_FILE_URL = `${import.meta.env.BASE_URL}trades.sqlite`

let databasePromise: Promise<Database> | undefined

function openFileStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(INDEXED_DB_NAME, INDEXED_DB_VERSION)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILE_STORE)
    }
    request.onerror = () => reject(request.error ?? new Error('无法打开本地 SQLite 文件存储'))
    request.onblocked = () => reject(new Error('本地数据库升级被其他标签页阻止，请关闭旧标签页后重试'))
    request.onsuccess = () => resolve(request.result)
  })
}

async function readFileStore(): Promise<Uint8Array | undefined> {
  const idb = await openFileStore()
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const transaction = idb.transaction(FILE_STORE, 'readonly')
      const request = transaction.objectStore(FILE_STORE).get(FILE_KEY)
      request.onerror = () => reject(request.error ?? new Error('无法读取 SQLite 数据库文件'))
      request.onsuccess = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error ?? new Error('读取 SQLite 数据库失败'))
    })
    if (value === undefined) return undefined
    if (value instanceof ArrayBuffer) return new Uint8Array(value)
    if (value instanceof Uint8Array) return value
    throw new Error('本地 SQLite 数据库文件格式不受支持')
  } finally {
    idb.close()
  }
}

async function writeFileStore(bytes: Uint8Array): Promise<void> {
  const idb = await openFileStore()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = idb.transaction(FILE_STORE, 'readwrite')
      transaction.objectStore(FILE_STORE).put(bytes, FILE_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('无法保存 SQLite 数据库文件'))
      transaction.onabort = () => reject(transaction.error ?? new Error('保存 SQLite 数据库失败'))
    })
  } finally {
    idb.close()
  }
}

async function loadPublishedDatabase(): Promise<Uint8Array> {
  const response = await fetch(SQLITE_FILE_URL)
  if (!response.ok) {
    throw new Error(`无法下载 SQLite 数据库文件（HTTP ${response.status}）`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

function readLegacyTrades(): Trade[] {
  const value = localStorage.getItem(LEGACY_KEY)
  if (value === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error('旧版浏览器数据无法解析；原始数据已保留，请先导出备份')
  }
  if (!isTradeList(parsed)) {
    throw new Error('旧版浏览器数据格式无效；原始数据已保留，请先导出备份')
  }
  return parsed
}

async function initializeDatabase(): Promise<Database> {
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
  const localBytes = await readFileStore()
  const databaseBytes = localBytes ?? await loadPublishedDatabase()
  const database = new SQL.Database(databaseBytes)
  database.run(TRADE_SCHEMA)

  if (!localBytes) {
    const legacyTrades = readLegacyTrades()
    if (legacyTrades.length > 0) {
      const merged = mergeDatabaseTrades(database, legacyTrades)
      replaceDatabaseTrades(database, merged)
    }
    await writeFileStore(database.export())
    if (localStorage.getItem(LEGACY_KEY) !== null) {
      localStorage.removeItem(LEGACY_KEY)
    }
  }
  return database
}

function getDatabase(): Promise<Database> {
  databasePromise ??= initializeDatabase().catch((error: unknown) => {
    databasePromise = undefined
    throw error
  })
  return databasePromise
}

export async function loadTrades(): Promise<Trade[]> {
  return readDatabaseTrades(await getDatabase())
}

export async function saveTrades(trades: Trade[]): Promise<void> {
  const database = await getDatabase()
  const previous = database.export()
  replaceDatabaseTrades(database, trades)
  try {
    await writeFileStore(database.export())
  } catch (error) {
    const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
    database.close()
    databasePromise = Promise.resolve(new SQL.Database(previous))
    throw error
  }
}

export async function deleteTrade(id: string): Promise<Trade[]> {
  const database = await getDatabase()
  const previous = database.export()
  deleteDatabaseTrade(database, id)
  try {
    await writeFileStore(database.export())
  } catch (error) {
    const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
    database.close()
    databasePromise = Promise.resolve(new SQL.Database(previous))
    throw error
  }
  return readDatabaseTrades(database)
}

export async function mergeTrades(trades: Trade[]): Promise<Trade[]> {
  const database = await getDatabase()
  const merged = mergeDatabaseTrades(database, trades)
  await saveTrades(merged)
  return merged
}

export async function importDatabaseFile(file: File): Promise<Trade[]> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
  let importedDatabase: Database | undefined
  try {
    importedDatabase = new SQL.Database(bytes)
    const table = importedDatabase.exec(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trades'`
    )
    if (table.length === 0) {
      throw new Error('此 SQLite 文件中没有 ETF 交易记录表')
    }
    importedDatabase.run(TRADE_SCHEMA)
    const database = await getDatabase()
    const previous = database.export()
    try {
      const merged = mergeDatabaseSnapshots(database, importedDatabase)
      await writeFileStore(database.export())
      return merged
    } catch (error) {
      const restored = new SQL.Database(previous)
      database.close()
      databasePromise = Promise.resolve(restored)
      throw error
    }
  } finally {
    importedDatabase?.close()
  }
}

export async function exportDatabaseFile(): Promise<Uint8Array> {
  return (await getDatabase()).export()
}

export interface DatabaseSnapshot {
  bytes: Uint8Array
  trades: Trade[]
  deletedTradeIds: string[]
}

export async function exportDatabaseSnapshot(): Promise<DatabaseSnapshot> {
  const database = await getDatabase()
  return {
    bytes: database.export(),
    trades: readDatabaseTrades(database),
    deletedTradeIds: readDeletedTradeIds(database)
  }
}

export async function mergeRemoteDatabase(
  bytes: Uint8Array
): Promise<DatabaseSnapshot> {
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
  const importedDatabase = new SQL.Database(bytes)
  try {
    const table = importedDatabase.exec(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trades'`
    )
    if (table.length === 0) {
      throw new Error('GitHub 上的 SQLite 文件没有 ETF 交易记录表')
    }
    importedDatabase.run(TRADE_SCHEMA)

    const database = await getDatabase()
    const previous = database.export()
    const merged = mergeDatabaseSnapshots(database, importedDatabase)
    try {
      await writeFileStore(database.export())
    } catch (error) {
      const restored = new SQL.Database(previous)
      database.close()
      databasePromise = Promise.resolve(restored)
      throw error
    }
    return {
      bytes: database.export(),
      trades: merged,
      deletedTradeIds: readDeletedTradeIds(database)
    }
  } finally {
    importedDatabase.close()
  }
}

export async function inspectDatabaseSnapshot(
  bytes: Uint8Array
): Promise<Omit<DatabaseSnapshot, 'bytes'>> {
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
  const database = new SQL.Database(bytes)
  try {
    const table = database.exec(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'trades'`
    )
    if (table.length === 0) {
      throw new Error('GitHub 上的 SQLite 文件没有 ETF 交易记录表')
    }
    database.run(TRADE_SCHEMA)
    return {
      trades: readDatabaseTrades(database),
      deletedTradeIds: readDeletedTradeIds(database)
    }
  } finally {
    database.close()
  }
}
