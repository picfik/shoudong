import {
  addTradeToDatabase,
  createEmptyDatabase,
  deleteTradeFromDatabase,
  isJsonDatabase,
  mergeDatabases,
  parseJsonDatabase,
  serializeJsonDatabase,
  type JsonDatabase
} from './database'
import { isTradeList, type Trade } from './portfolio'

const STORAGE_KEY = 'shoudong-etf-trades-v2'

function readLocalDatabase(): JsonDatabase {
  const value = localStorage.getItem(STORAGE_KEY)
  if (value === null) return createEmptyDatabase()
  try {
    return parseJsonDatabase(value)
  } catch {
    throw new Error('本地数据格式不正确，请先导出备份再清空浏览器数据')
  }
}

function writeLocalDatabase(database: JsonDatabase): void {
  localStorage.setItem(STORAGE_KEY, serializeJsonDatabase(database))
}

export async function loadTrades(): Promise<Trade[]> {
  return readLocalDatabase().trades
}

export async function saveTrades(trades: Trade[]): Promise<void> {
  if (!isTradeList(trades)) throw new Error('交易记录格式不正确，未保存')
  const database = readLocalDatabase()
  database.trades = trades
  writeLocalDatabase(database)
}

export async function deleteTrade(id: string): Promise<Trade[]> {
  const database = readLocalDatabase()
  const trades = deleteTradeFromDatabase(database, id)
  writeLocalDatabase(database)
  return trades
}

export async function addTrade(trade: Trade): Promise<Trade[]> {
  const database = readLocalDatabase()
  const trades = addTradeToDatabase(database, trade)
  writeLocalDatabase(database)
  return trades
}

export async function importDatabaseFile(file: File): Promise<Trade[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new Error('备份文件不是有效的 JSON')
  }

  let imported: JsonDatabase
  if (isJsonDatabase(parsed)) {
    imported = parsed
  } else if (isTradeList(parsed)) {
    imported = { version: 1, trades: parsed, deletedTradeIds: [] }
  } else {
    throw new Error('备份文件格式不正确，未导入任何记录')
  }

  const merged = mergeDatabases(readLocalDatabase(), imported)
  writeLocalDatabase(merged)
  return merged.trades
}

export async function exportDatabaseFile(): Promise<string> {
  return serializeJsonDatabase(readLocalDatabase())
}

export async function getLocalDatabase(): Promise<JsonDatabase> {
  return readLocalDatabase()
}

export async function saveLocalDatabase(database: JsonDatabase): Promise<void> {
  writeLocalDatabase(database)
}

export async function mergeRemoteDatabase(
  remote: JsonDatabase
): Promise<JsonDatabase> {
  const merged = mergeDatabases(readLocalDatabase(), remote)
  writeLocalDatabase(merged)
  return merged
}
