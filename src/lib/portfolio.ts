export type TradeSide = 'buy' | 'sell'

export type Trade = {
  id: string
  datasetId: string
  strategy: string
  code: string
  name: string
  side: TradeSide
  date: string
  price: number
  quantity: number
  position: number
  costBasis: number
  profit: number
  returnRate: number
  createdAt: number
}

export type ClosedCycle = {
  code: string
  name: string
  buyDate: string
  sellDate: string
  sellTradeId: string
  buyAmount: number
  sellAmount: number
  profit: number
  returnRate: number
  holdingDays: number
  buyQuantity: number
}

export type Position = {
  code: string
  name: string
  quantity: number
  cost: number
  averageCost: number
  buyDate: string
}

export type Portfolio = {
  cycles: ClosedCycle[]
  positions: Position[]
  symbols: SymbolStats[]
  totalBuyAmount: number
  totalSellAmount: number
  totalProfit: number
  totalReturn: number
  annualizedReturn: number
  winRate: number
  closedCount: number
}

export type SymbolStats = {
  code: string
  name: string
  closedCount: number
  wins: number
  profit: number
  buyAmount: number
  returnRate: number
  winRate: number
  openQuantity: number
}

type OpenLot = {
  trade: Trade
  quantity: number
}

type OpenCycle = {
  code: string
  name: string
  lots: OpenLot[]
  quantity: number
  amount: number
}

export function calculatePortfolio(
  trades: Trade[],
  useRecordedMetrics = false
): Portfolio {
  const chronological = sortTrades(trades)
  const openByCode = new Map<string, OpenCycle>()
  const cycles: ClosedCycle[] = []

  for (const trade of chronological) {
    let open = openByCode.get(trade.code)
    if (trade.side === 'buy') {
      if (!open) {
        open = {
          code: trade.code,
          name: trade.name,
          lots: [],
          quantity: 0,
          amount: 0
        }
        openByCode.set(trade.code, open)
      }
      open.lots.push({ trade, quantity: trade.quantity })
      open.quantity += trade.quantity
      open.amount += trade.price * trade.quantity
      open.name = trade.name
      continue
    }

    if (!open || trade.quantity <= 0 || trade.quantity > open.quantity) {
      continue
    }

    const quantityBeforeSale = open.quantity
    const sellAmount = trade.price * trade.quantity
    const calculatedBuyAmount = (open.amount / quantityBeforeSale) * trade.quantity
    const buyAmount =
      useRecordedMetrics && trade.returnRate !== 0
        ? trade.profit / trade.returnRate
        : useRecordedMetrics && trade.costBasis > 0
          ? trade.costBasis * trade.quantity
          : calculatedBuyAmount
    const profit = useRecordedMetrics ? trade.profit : sellAmount - buyAmount
    const weightedDays = open.lots.reduce(
      (total, lot) =>
        total +
        lot.trade.price *
          lot.quantity *
          Math.max(0, dayDifference(lot.trade.date, trade.date)),
      0
    )
    const holdingDays =
      buyAmount > 0
        ? Math.max(
            1,
            Math.round(
              (weightedDays * (trade.quantity / quantityBeforeSale)) / buyAmount
            )
          )
        : 1

    cycles.push({
      code: trade.code,
      name: trade.name || open.name,
      buyDate: open.lots[0]?.trade.date ?? trade.date,
      sellDate: trade.date,
      sellTradeId: trade.id,
      buyAmount,
      sellAmount,
      profit,
      returnRate:
        useRecordedMetrics && trade.returnRate !== 0
          ? trade.returnRate
          : buyAmount > 0
            ? profit / buyAmount
            : 0,
      holdingDays,
      buyQuantity: trade.quantity
    })

    const remainingRatio = (quantityBeforeSale - trade.quantity) / quantityBeforeSale
    open.quantity -= trade.quantity
    open.amount -= calculatedBuyAmount
    open.lots = open.lots
      .map((lot) => ({ ...lot, quantity: lot.quantity * remainingRatio }))
      .filter((lot) => lot.quantity > 0)
    if (open.quantity === 0) openByCode.delete(trade.code)
  }

  const positions = [...openByCode.values()]
    .filter((position) => position.quantity > 0)
    .map((position) => ({
      code: position.code,
      name: position.name,
      quantity: position.quantity,
      cost: position.amount,
      averageCost: position.amount / position.quantity,
      buyDate: position.lots[0]?.trade.date ?? ''
    }))
  const totalBuyAmount = cycles.reduce((sum, cycle) => sum + cycle.buyAmount, 0)
  const totalSellAmount = cycles.reduce((sum, cycle) => sum + cycle.sellAmount, 0)
  const totalProfit = useRecordedMetrics
    ? cycles.reduce((sum, cycle) => sum + cycle.profit, 0)
    : totalSellAmount - totalBuyAmount
  const totalReturn = totalBuyAmount > 0 ? totalProfit / totalBuyAmount : 0
  const weightedHoldingDays =
    totalBuyAmount > 0
      ? cycles.reduce(
          (sum, cycle) => sum + cycle.buyAmount * cycle.holdingDays,
          0
        ) / totalBuyAmount
      : 0
  const annualizedReturn =
    totalBuyAmount > 0 && weightedHoldingDays > 0 && totalReturn > -1
      ? Math.pow(1 + totalReturn, 365 / weightedHoldingDays) - 1
      : 0

  const statsByCode = new Map<string, SymbolStats>()
  for (const cycle of cycles) {
    const stats = statsByCode.get(cycle.code) ?? {
      code: cycle.code,
      name: cycle.name,
      closedCount: 0,
      wins: 0,
      profit: 0,
      buyAmount: 0,
      returnRate: 0,
      winRate: 0,
      openQuantity: 0
    }
    stats.closedCount += 1
    stats.wins += cycle.profit > 0 ? 1 : 0
    stats.profit += cycle.profit
    stats.buyAmount += cycle.buyAmount
    statsByCode.set(cycle.code, stats)
  }
  for (const position of positions) {
    const stats = statsByCode.get(position.code) ?? {
      code: position.code,
      name: position.name,
      closedCount: 0,
      wins: 0,
      profit: 0,
      buyAmount: 0,
      returnRate: 0,
      winRate: 0,
      openQuantity: 0
    }
    stats.openQuantity = position.quantity
    statsByCode.set(position.code, stats)
  }
  const symbols = [...statsByCode.values()]
    .map((stats) => ({
      ...stats,
      returnRate: stats.buyAmount > 0 ? stats.profit / stats.buyAmount : 0,
      winRate: stats.closedCount > 0 ? stats.wins / stats.closedCount : 0
    }))
    .sort((a, b) => b.profit - a.profit || a.code.localeCompare(b.code))

  return {
    cycles: cycles.reverse(),
    positions,
    symbols,
    totalBuyAmount,
    totalSellAmount,
    totalProfit,
    totalReturn,
    annualizedReturn,
    winRate:
      cycles.length > 0
        ? cycles.filter((cycle) => cycle.profit > 0).length / cycles.length
        : 0,
    closedCount: cycles.length
  }
}

export function calculateTradeDetails(trades: Trade[]): Trade[] {
  const openByCode = new Map<string, { quantity: number; amount: number }>()
  const details = new Map<string, Omit<Trade, 'id' | 'datasetId' | 'strategy' | 'code' | 'name' | 'side' | 'date' | 'price' | 'quantity' | 'createdAt'>>()

  for (const trade of sortTrades(trades)) {
    const open = openByCode.get(trade.code) ?? { quantity: 0, amount: 0 }
    if (trade.side === 'buy') {
      open.quantity += trade.quantity
      open.amount += trade.price * trade.quantity
      openByCode.set(trade.code, open)
      details.set(trade.id, {
        position: open.quantity,
        costBasis: open.amount / open.quantity,
        profit: 0,
        returnRate: 0
      })
      continue
    }

    const costBasis = open.quantity > 0 ? open.amount / open.quantity : 0
    const validSale = trade.quantity > 0 && trade.quantity <= open.quantity
    const buyAmount = validSale ? costBasis * trade.quantity : 0
    const profit = validSale ? trade.price * trade.quantity - buyAmount : 0
    if (validSale) {
      open.quantity -= trade.quantity
      open.amount -= buyAmount
      if (open.quantity === 0) openByCode.delete(trade.code)
      else openByCode.set(trade.code, open)
    }
    details.set(trade.id, {
      position: open.quantity,
      costBasis,
      profit,
      returnRate: buyAmount > 0 ? profit / buyAmount : 0
    })
  }

  return trades.map((trade) => ({ ...trade, ...details.get(trade.id) }))
}

export function sortTrades(trades: Trade[]): Trade[] {
  return [...trades].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      first.createdAt - second.createdAt ||
      first.id.localeCompare(second.id)
  )
}

function dayDifference(start: string, end: string): number {
  const startTime = new Date(`${start}T00:00:00`).getTime()
  const endTime = new Date(`${end}T00:00:00`).getTime()
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return 0
  return (endTime - startTime) / 86_400_000
}

export function isTradeList(value: unknown): value is Trade[] {
  return (
    Array.isArray(value) &&
    value.every(
      (trade) =>
        typeof trade === 'object' &&
        trade !== null &&
        typeof trade.id === 'string' &&
        typeof trade.datasetId === 'string' &&
        typeof trade.strategy === 'string' &&
        typeof trade.code === 'string' &&
        /^\d{6}$/.test(trade.code) &&
        typeof trade.name === 'string' &&
        (trade.side === 'buy' || trade.side === 'sell') &&
        typeof trade.date === 'string' &&
        typeof trade.price === 'number' &&
        Number.isFinite(trade.price) &&
        trade.price > 0 &&
        typeof trade.quantity === 'number' &&
        Number.isSafeInteger(trade.quantity) &&
        trade.quantity > 0 &&
        typeof trade.position === 'number' &&
        Number.isSafeInteger(trade.position) &&
        trade.position >= 0 &&
        typeof trade.costBasis === 'number' &&
        Number.isFinite(trade.costBasis) &&
        trade.costBasis >= 0 &&
        typeof trade.profit === 'number' &&
        Number.isFinite(trade.profit) &&
        typeof trade.returnRate === 'number' &&
        Number.isFinite(trade.returnRate) &&
        typeof trade.createdAt === 'number' &&
        Number.isFinite(trade.createdAt)
    )
  )
}
