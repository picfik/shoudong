import {
  addTradeToDatabase,
  createEmptyDatabase,
  deleteTradeFromDatabase,
  mergeDatabases,
  parseLegacyJsonDatabase,
  type LedgerDatabase
} from './database'
import { isTradeList, type Trade } from './portfolio'
import { createSqliteFile, parseSqliteFile } from './sqlite-database'

const LEGACY_STORAGE_KEY = 'shoudong-etf-trades-v2'
const LOCAL_DATABASE_NAME = 'shoudong-etf-ledger'
const LOCAL_DATABASE_STORE = 'files'
const LOCAL_DATABASE_KEY = 'main'

let databaseQueue: Promise<void> = Promise.resolve()

function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = databaseQueue.then(operation, operation)
  databaseQueue = result.then(() => undefined, () => undefined)
  return result
}

function openLocalDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LOCAL_DATABASE_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(
      new Error(`无法打开本地 SQLite 存储：${request.error?.message ?? 'IndexedDB 错误'}`)
    )
    request.onblocked = () => reject(new Error('本地数据库升级被其他页面阻止'))
  })
}

async function readSqliteFile(): Promise<ArrayBuffer | undefined> {
  const database = await openLocalDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const request = database
        .transaction(LOCAL_DATABASE_STORE, 'readonly')
        .objectStore(LOCAL_DATABASE_STORE)
        .get(LOCAL_DATABASE_KEY)
      request.onsuccess = () => resolve(request.result as ArrayBuffer | undefined)
      request.onerror = () => reject(
        new Error(`无法读取本地 SQLite 文件：${request.error?.message ?? 'IndexedDB 错误'}`)
      )
    })
  } finally {
    database.close()
  }
}

async function writeSqliteFile(bytes: Uint8Array): Promise<void> {
  const database = await openLocalDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(LOCAL_DATABASE_STORE, 'readwrite')
      transaction.objectStore(LOCAL_DATABASE_STORE).put(bytes.slice().buffer, LOCAL_DATABASE_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(
        new Error(`无法保存本地 SQLite 文件：${transaction.error?.message ?? 'IndexedDB 错误'}`)
      )
      transaction.onabort = () => reject(
        new Error(`本地 SQLite 保存已中止：${transaction.error?.message ?? 'IndexedDB 错误'}`)
      )
    })
  } finally {
    database.close()
  }
}

async function readDatabaseUnlocked(): Promise<LedgerDatabase> {
  const bytes = await readSqliteFile()
  if (bytes) return parseSqliteFile(new Uint8Array(bytes))

  const legacyText = window.localStorage.getItem(LEGACY_STORAGE_KEY)
  const database = legacyText
    ? parseLegacyJsonDatabase(legacyText)
    : createEmptyDatabase()
  await writeSqliteFile(await createSqliteFile(database))
  if (legacyText !== null) window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  return database
}

async function writeDatabaseUnlocked(database: LedgerDatabase): Promise<void> {
  await writeSqliteFile(await createSqliteFile(database))
}

export async function loadTrades(): Promise<Trade[]> {
  return runExclusive(async () => (await readDatabaseUnlocked()).trades)
}

export async function saveTrades(trades: Trade[]): Promise<void> {
  if (!isTradeList(trades)) throw new Error('交易记录格式不正确，未保存')
  await runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    database.trades = trades
    await writeDatabaseUnlocked(database)
  })
}

export async function deleteTrade(id: string): Promise<Trade[]> {
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    const trades = deleteTradeFromDatabase(database, id)
    await writeDatabaseUnlocked(database)
    return trades
  })
}

export async function addTrade(trade: Trade): Promise<Trade[]> {
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    const trades = addTradeToDatabase(database, trade)
    await writeDatabaseUnlocked(database)
    return trades
  })
}

export async function importDatabaseFile(file: File): Promise<Trade[]> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let imported: LedgerDatabase
  if (new TextDecoder().decode(bytes.subarray(0, 16)).startsWith('SQLite format 3')) {
    imported = await parseSqliteFile(bytes)
  } else {
    imported = parseLegacyJsonDatabase(new TextDecoder().decode(bytes))
  }

  return runExclusive(async () => {
    const merged = mergeDatabases(await readDatabaseUnlocked(), imported)
    await writeDatabaseUnlocked(merged)
    return merged.trades
  })
}

export async function exportDatabaseFile(): Promise<Uint8Array> {
  return runExclusive(async () => createSqliteFile(await readDatabaseUnlocked()))
}

export async function mergeRemoteDatabase(
  remote: LedgerDatabase
): Promise<LedgerDatabase> {
  return runExclusive(async () => {
    const merged = mergeDatabases(await readDatabaseUnlocked(), remote)
    await writeDatabaseUnlocked(merged)
    return merged
  })
}
