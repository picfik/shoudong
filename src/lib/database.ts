import { isTradeList, type Trade } from './portfolio.ts'

export interface LedgerDatabase {
  version: 1
  trades: Trade[]
  deletedTradeIds: string[]
}

export function createEmptyDatabase(): LedgerDatabase {
  return { version: 1, trades: [], deletedTradeIds: [] }
}

export function isLedgerDatabase(value: unknown): value is LedgerDatabase {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    isTradeList(record.trades) &&
    Array.isArray(record.deletedTradeIds) &&
    record.deletedTradeIds.every((id) => typeof id === 'string')
  )
}

export function parseLegacyJsonDatabase(text: string): LedgerDatabase {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('备份文件不是有效的 JSON')
  }

  if (isTradeList(parsed)) {
    return { version: 1, trades: sortTrades(parsed), deletedTradeIds: [] }
  }
  if (!isLedgerDatabase(parsed)) {
    throw new Error('备份文件格式不正确，未导入任何记录')
  }
  return {
    version: 1,
    trades: sortTrades(parsed.trades),
    deletedTradeIds: [...new Set(parsed.deletedTradeIds)].sort()
  }
}

export function mergeDatabases(
  base: LedgerDatabase,
  imported: LedgerDatabase
): LedgerDatabase {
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

export function addTradeToDatabase(
  database: LedgerDatabase,
  trade: Trade
): Trade[] {
  const trades = sortTrades([...database.trades, trade])
  database.trades = trades
  return trades
}

export function deleteTradeFromDatabase(
  database: LedgerDatabase,
  id: string
): Trade[] {
  database.trades = database.trades.filter((trade) => trade.id !== id)
  if (!database.deletedTradeIds.includes(id)) {
    database.deletedTradeIds = [...database.deletedTradeIds, id].sort()
  }
  return database.trades
}

export function sortTrades(trades: Trade[]): Trade[] {
  return [...trades].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      first.createdAt - second.createdAt ||
      first.id.localeCompare(second.id)
  )
}
