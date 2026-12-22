import {
  addPricesToDatabase,
  addTradeToDatabase,
  createEmptyDatabase,
  deleteCsvDatasetFromDatabase,
  deleteTradeFromDatabase,
  ledgerDatabasesEqual,
  mergeDatabases,
  parseLegacyJsonDatabase,
  type DailyPrice,
  type LedgerDatabase
} from './database'
import { isTradeList, type Trade } from './portfolio'
import {
  createSqliteFile,
  parseSqliteFile,
  parseSqliteFileWithVersion
} from './sqlite-database'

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
  if (bytes) {
    const sqliteBytes = new Uint8Array(bytes)
    const { database, schemaVersion } = await parseSqliteFileWithVersion(sqliteBytes)
    if (schemaVersion !== 3) await writeDatabaseUnlocked(database)
    return database
  }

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

export async function loadDatabase(): Promise<LedgerDatabase> {
  return runExclusive(readDatabaseUnlocked)
}

export async function loadTrades(): Promise<Trade[]> {
  return (await loadDatabase()).trades
}

export async function addTrade(trade: Trade): Promise<LedgerDatabase> {
  if (!isTradeList([trade])) throw new Error('交易记录格式不正确，未保存')
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    addTradeToDatabase(database, trade)
    await writeDatabaseUnlocked(database)
    return database
  })
}

export async function deleteTrade(id: string): Promise<LedgerDatabase> {
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    deleteTradeFromDatabase(database, id)
    await writeDatabaseUnlocked(database)
    return database
  })
}

export async function deleteCsvDataset(id: string): Promise<LedgerDatabase> {
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    deleteCsvDatasetFromDatabase(database, id)
    await writeDatabaseUnlocked(database)
    return database
  })
}

export async function importDatabaseFile(file: File): Promise<LedgerDatabase> {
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
    return merged
  })
}

export async function importCsvDataset(
  dataset: LedgerDatabase['datasets'][number],
  trades: Trade[]
): Promise<LedgerDatabase> {
  if (
    dataset.kind !== 'csv' ||
    !dataset.id ||
    !dataset.name ||
    !Number.isFinite(dataset.createdAt) ||
    !isTradeList(trades) ||
    trades.some((trade) => trade.datasetId !== dataset.id)
  ) {
    throw new Error('CSV 数据集格式不正确，未导入任何记录')
  }
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    const newTradeIds = new Set(trades.map((trade) => trade.id))
    if (database.datasets.some((item) => item.id === dataset.id)) {
      throw new Error('该 CSV 数据集已存在，请重新选择文件')
    }
    if (
      newTradeIds.size !== trades.length ||
      trades.some((trade) =>
        database.trades.some((existing) => existing.id === trade.id)
      )
    ) {
      throw new Error('CSV 中的交易编号重复，未导入任何记录')
    }
    database.datasets.push(dataset)
    database.trades = [...database.trades, ...trades]
    await writeDatabaseUnlocked(database)
    return database
  })
}

export async function saveDailyPrices(prices: DailyPrice[]): Promise<LedgerDatabase> {
  return runExclusive(async () => {
    const database = await readDatabaseUnlocked()
    addPricesToDatabase(database, prices)
    await writeDatabaseUnlocked(database)
    return database
  })
}

export async function exportDatabaseFile(): Promise<Uint8Array> {
  return runExclusive(async () => createSqliteFile(await readDatabaseUnlocked()))
}

export async function mergeRemoteDatabase(
  remote: LedgerDatabase
): Promise<{ database: LedgerDatabase; changed: boolean }> {
  return runExclusive(async () => {
    const current = await readDatabaseUnlocked()
    const merged = mergeDatabases(current, remote)
    const changed = !ledgerDatabasesEqual(current, merged)
    if (changed) await writeDatabaseUnlocked(merged)
    return { database: merged, changed }
  })
}
