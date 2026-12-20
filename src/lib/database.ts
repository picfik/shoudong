import { isTradeList, type Trade } from './portfolio.ts'

export interface JsonDatabase {
  version: 1
  trades: Trade[]
  deletedTradeIds: string[]
}

export function createEmptyDatabase(): JsonDatabase {
  return { version: 1, trades: [], deletedTradeIds: [] }
}

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string')
  )
}

export function isJsonDatabase(value: unknown): value is JsonDatabase {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    isTradeList(record.trades) &&
    isStringList(record.deletedTradeIds)
  )
}

export function parseJsonDatabase(text: string): JsonDatabase {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('数据库文件不是有效的 JSON')
  }
  if (!isJsonDatabase(parsed)) {
    throw new Error('数据库文件格式不正确')
  }
  return {
    version: 1,
    trades: sortTrades(parsed.trades),
    deletedTradeIds: [...parsed.deletedTradeIds].sort()
  }
}

export function serializeJsonDatabase(database: JsonDatabase): string {
  return JSON.stringify(database, null, 2)
}

function sortTrades(trades: Trade[]): Trade[] {
  return [...trades].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      first.createdAt - second.createdAt ||
      first.id.localeCompare(second.id)
  )
}

/**
 * Merges two databases by trade id. The imported version wins on duplicates.
 * Deleted ids are unioned so a deletion on one device is not revived by another.
 */
export function mergeDatabases(
  base: JsonDatabase,
  imported: JsonDatabase
): JsonDatabase {
  const deletedIds = new Set([...base.deletedTradeIds, ...imported.deletedTradeIds])
  const merged = new Map<string, Trade>()
  for (const trade of base.trades) merged.set(trade.id, trade)
  for (const trade of imported.trades) merged.set(trade.id, trade)

  return {
    version: 1,
    trades: sortTrades(
      [...merged.values()].filter((trade) => !deletedIds.has(trade.id))
    ),
    deletedTradeIds: [...deletedIds].sort()
  }
}

export function addTradeToDatabase(database: JsonDatabase, trade: Trade): Trade[] {
  const trades = sortTrades([...database.trades, trade])
  database.trades = trades
  return trades
}

export function deleteTradeFromDatabase(
  database: JsonDatabase,
  id: string
): Trade[] {
  database.trades = database.trades.filter((trade) => trade.id !== id)
  if (!database.deletedTradeIds.includes(id)) {
    database.deletedTradeIds = [...database.deletedTradeIds, id].sort()
  }
  return database.trades
}
