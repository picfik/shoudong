import {
  calculateTradeDetails,
  isTradeList,
  sortTrades,
  type Trade
} from './portfolio.ts'

export type TradeDataset = {
  id: string
  name: string
  kind: 'manual' | 'csv'
  createdAt: number
}

export type DailyPrice = {
  code: string
  date: string
  close: number
  fetchedAt: number
}

export interface LedgerDatabase {
  version: 2
  datasets: TradeDataset[]
  trades: Trade[]
  prices: DailyPrice[]
  deletedTradeIds: string[]
}

export const MANUAL_DATASET_ID = 'manual'

export function createEmptyDatabase(): LedgerDatabase {
  return {
    version: 2,
    datasets: [
      { id: MANUAL_DATASET_ID, name: '手动录入', kind: 'manual', createdAt: 0 }
    ],
    trades: [],
    prices: [],
    deletedTradeIds: []
  }
}

export function isLedgerDatabase(value: unknown): value is LedgerDatabase {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (
    record.version !== 2 ||
    !isTradeList(record.trades) ||
    !Array.isArray(record.datasets) ||
    !Array.isArray(record.prices) ||
    !Array.isArray(record.deletedTradeIds) ||
    !record.deletedTradeIds.every((id) => typeof id === 'string')
  ) {
    return false
  }

  const datasets = record.datasets as unknown[]
  const datasetIds = new Set<string>()
  if (
    !datasets.every((dataset) => {
      if (typeof dataset !== 'object' || dataset === null) return false
      const item = dataset as Record<string, unknown>
      if (
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        (item.kind !== 'manual' && item.kind !== 'csv') ||
        typeof item.createdAt !== 'number' ||
        !Number.isFinite(item.createdAt) ||
        datasetIds.has(item.id)
      ) {
        return false
      }
      datasetIds.add(item.id)
      return true
    })
  ) {
    return false
  }

  const trades = record.trades as Trade[]
  const tradeIds = new Set<string>()
  if (
    !trades.every((trade) => {
      if (!datasetIds.has(trade.datasetId) || tradeIds.has(trade.id)) return false
      tradeIds.add(trade.id)
      return true
    }) ||
    !datasets.some(
      (dataset) =>
        (dataset as TradeDataset).id === MANUAL_DATASET_ID &&
        (dataset as TradeDataset).kind === 'manual'
    )
  ) {
    return false
  }

  const priceKeys = new Set<string>()
  return (record.prices as unknown[]).every((price) => {
    if (typeof price !== 'object' || price === null) return false
    const item = price as Record<string, unknown>
    if (
      typeof item.code !== 'string' ||
      !/^\d{6}$/.test(item.code) ||
      typeof item.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.date) ||
      typeof item.close !== 'number' ||
      !Number.isFinite(item.close) ||
      item.close <= 0 ||
      typeof item.fetchedAt !== 'number' ||
      !Number.isFinite(item.fetchedAt)
    ) return false
    const key = `${item.code}:${item.date}`
    if (priceKeys.has(key)) return false
    priceKeys.add(key)
    return true
  })
}

export function createMigratedDatabase(
  legacyTrades: unknown[],
  deletedTradeIds: string[] = []
): LedgerDatabase {
  const database = createEmptyDatabase()
  const trades = legacyTrades.map((value, index) => {
    if (typeof value !== 'object' || value === null) {
      throw new Error('备份文件中的交易记录格式不正确，未导入任何记录')
    }
    const record = value as Record<string, unknown>
    const trade: Trade = {
      id: typeof record.id === 'string' ? record.id : `legacy-${index}`,
      datasetId: MANUAL_DATASET_ID,
      strategy:
        typeof record.strategy === 'string'
          ? record.strategy
          : typeof record.note === 'string'
            ? record.note
            : '',
      code: String(record.code ?? ''),
      name: String(record.name ?? ''),
      side: record.side === 'buy' ? 'buy' : record.side === 'sell' ? 'sell' : 'invalid',
      date: String(record.date ?? ''),
      price: Number(record.price),
      quantity: Number(record.quantity),
      position: Number(record.position ?? 0),
      costBasis: Number(record.costBasis ?? 0),
      profit: Number(record.profit ?? 0),
      returnRate: Number(record.returnRate ?? 0),
      createdAt: Number(record.createdAt)
    } as Trade
    if (
      typeof record.id !== 'string' ||
      typeof record.createdAt !== 'number' ||
      !Number.isFinite(record.createdAt) ||
      !isTradeList([trade])
    ) {
      throw new Error('备份文件中的交易记录格式不正确，未导入任何记录')
    }
    return trade
  })
  if (new Set(trades.map((trade) => trade.id)).size !== trades.length) {
    throw new Error('备份文件中存在重复的交易记录，未导入任何记录')
  }
  database.trades = calculateTradeDetails(trades)
  database.deletedTradeIds = [...new Set(deletedTradeIds)].sort()
  return database
}

export function parseLegacyJsonDatabase(text: string): LedgerDatabase {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('备份文件不是有效的 JSON')
  }

  if (isLedgerDatabase(parsed)) {
    return {
      ...parsed,
      datasets: [...parsed.datasets],
      trades: sortTrades(parsed.trades),
      prices: [...parsed.prices].sort(
        (first, second) =>
          first.code.localeCompare(second.code) ||
          first.date.localeCompare(second.date)
      ),
      deletedTradeIds: [...new Set(parsed.deletedTradeIds)].sort()
    }
  }

  if (Array.isArray(parsed)) return createMigratedDatabase(parsed)
  if (typeof parsed === 'object' && parsed !== null) {
    const record = parsed as Record<string, unknown>
    if (
      record.version === 1 &&
      Array.isArray(record.trades) &&
      (record.deletedTradeIds === undefined ||
        (Array.isArray(record.deletedTradeIds) &&
          record.deletedTradeIds.every((id) => typeof id === 'string')))
    ) {
      return createMigratedDatabase(
        record.trades,
        (record.deletedTradeIds as string[] | undefined) ?? []
      )
    }
  }
  throw new Error('备份文件格式不正确，未导入任何记录')
}

export function mergeDatabases(
  base: LedgerDatabase,
  imported: LedgerDatabase
): LedgerDatabase {
  const deletedIds = new Set([...base.deletedTradeIds, ...imported.deletedTradeIds])
  const trades = new Map<string, Trade>()
  for (const trade of base.trades) trades.set(trade.id, trade)
  for (const trade of imported.trades) trades.set(trade.id, trade)

  const datasets = new Map<string, TradeDataset>()
  for (const dataset of base.datasets) datasets.set(dataset.id, dataset)
  for (const dataset of imported.datasets) datasets.set(dataset.id, dataset)

  const prices = new Map<string, DailyPrice>()
  for (const point of [...base.prices, ...imported.prices]) {
    const key = `${point.code}:${point.date}`
    const current = prices.get(key)
    if (!current || point.fetchedAt >= current.fetchedAt) prices.set(key, point)
  }

  return {
    version: 2,
    datasets: [...datasets.values()].sort(
      (first, second) =>
        first.createdAt - second.createdAt || first.id.localeCompare(second.id)
    ),
    trades: sortTrades(
      [...trades.values()].filter((trade) => !deletedIds.has(trade.id))
    ),
    prices: [...prices.values()].sort(
      (first, second) =>
        first.code.localeCompare(second.code) ||
        first.date.localeCompare(second.date)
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

export function addPricesToDatabase(
  database: LedgerDatabase,
  prices: DailyPrice[]
): DailyPrice[] {
  const merged = new Map(
    database.prices.map((point) => [`${point.code}:${point.date}`, point])
  )
  for (const point of prices) {
    const key = `${point.code}:${point.date}`
    const current = merged.get(key)
    if (!current || point.fetchedAt >= current.fetchedAt) merged.set(key, point)
  }
  database.prices = [...merged.values()].sort(
    (first, second) =>
      first.code.localeCompare(second.code) ||
      first.date.localeCompare(second.date)
  )
  return database.prices
}
