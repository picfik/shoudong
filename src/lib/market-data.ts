import { getEtfSymbol } from './etf.ts'

export type MarketPricePoint = {
  code: string
  date: string
  close: number
}

type TencentKlineResponse = {
  data?: Record<string, { qfqday?: string[][]; day?: string[][] }>
  msg?: string
}

const CHUNK_DAYS = 300

export async function fetchHistoricalPrices(
  code: string,
  startDate: string,
  endDate: string,
  signal?: AbortSignal
): Promise<MarketPricePoint[]> {
  const symbol = getEtfSymbol(code)
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    throw new Error('行情查询日期范围无效')
  }

  const points = new Map<string, MarketPricePoint>()
  let chunkStart = startDate
  while (chunkStart <= endDate) {
    const chunkEnd = minDate(addDays(chunkStart, CHUNK_DAYS - 1), endDate)
    const query = new URLSearchParams({
      param: `${symbol},day,${chunkStart},${chunkEnd},320,qfq`
    })
    let response: Response
    try {
      response = await fetch(
        `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?${query.toString()}`,
        { signal, cache: 'no-store' }
      )
    } catch (error) {
      if (signal?.aborted) throw error
      throw new Error('无法连接公开行情服务，请检查网络后重试')
    }
    if (!response.ok) {
      throw new Error(`行情服务请求失败（HTTP ${response.status}）`)
    }

    let payload: TencentKlineResponse
    try {
      payload = await response.json() as TencentKlineResponse
    } catch {
      throw new Error('行情服务返回的数据格式不正确')
    }
    const quote = payload.data?.[symbol]
    const rows =
      quote?.qfqday && quote.qfqday.length > 0
        ? quote.qfqday
        : quote?.day ?? []
    for (const row of rows) {
      const date = row[0]
      const close = Number(row[2])
      if (
        typeof date === 'string' &&
        date >= chunkStart &&
        date <= chunkEnd &&
        Number.isFinite(close) &&
        close > 0
      ) {
        points.set(date, { code, date, close })
      }
    }
    chunkStart = addDays(chunkEnd, 1)
  }

  if (points.size === 0) {
    throw new Error(`没有获取到 ${code} 的日线行情，请确认代码及日期范围`)
  }
  return [...points.values()].sort((first, second) =>
    first.date.localeCompare(second.date)
  )
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function minDate(first: string, second: string): string {
  return first < second ? first : second
}
