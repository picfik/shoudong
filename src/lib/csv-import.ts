import type { Trade, TradeSide } from './portfolio'
import type { TradeDataset } from './database'

const REQUIRED_COLUMNS = [
  '策略',
  '代码',
  '名称',
  '日期',
  '类型',
  '价格',
  '数量',
  '持仓',
  '成本基准',
  '盈亏',
  '收益率%'
]

export function parseTradeCsv(
  text: string,
  fileName: string,
  now = Date.now()
): { dataset: TradeDataset; trades: Trade[] } {
  const rows = parseCsvRecords(text.replace(/^\uFEFF/, ''))
  const header = rows.shift()?.map((value) => value.trim())
  if (!header) throw new Error('CSV 文件为空')
  const duplicate = REQUIRED_COLUMNS.find(
    (column) => header.filter((value) => value === column).length > 1
  )
  if (duplicate) throw new Error(`CSV 列「${duplicate}」重复`)
  const columnIndexes = new Map(header.map((value, index) => [value, index]))
  const missing = REQUIRED_COLUMNS.filter((column) => !columnIndexes.has(column))
  if (missing.length > 0) {
    throw new Error(`CSV 缺少必需列：${missing.join('、')}`)
  }
  const dataset: TradeDataset = {
    id: `csv-${createId()}`,
    name: fileName,
    kind: 'csv',
    createdAt: now
  }
  const trades = rows.map((row, index) => {
    const lineNumber = index + 2
    if (row.length !== header.length) {
      throw new Error(`第 ${lineNumber} 行的列数与表头不一致`)
    }
    const value = (column: string) => row[columnIndexes.get(column)!]?.trim() ?? ''
    const code = value('代码')
    if (!/^\d{6}$/.test(code)) {
      throw new Error(`第 ${lineNumber} 行的 ETF 代码必须是 6 位数字`)
    }
    const date = value('日期')
    if (!isIsoDate(date)) {
      throw new Error(`第 ${lineNumber} 行的日期格式无效，应为 YYYY-MM-DD`)
    }
    const side = parseSide(value('类型'), lineNumber)
    const price = parseNumber(value('价格'), '价格', lineNumber)
    const quantity = parseNumber(value('数量'), '数量', lineNumber)
    const position = parseNumber(value('持仓'), '持仓', lineNumber)
    const costBasis = parseNumber(value('成本基准'), '成本基准', lineNumber, true)
    const profit = parseNumber(value('盈亏'), '盈亏', lineNumber, true)
    const rawReturnRate = value('收益率%').replace(/%$/, '').trim()
    const returnRate = parseNumber(rawReturnRate, '收益率%', lineNumber, true) / 100
    const name = value('名称')
    if (!name) throw new Error(`第 ${lineNumber} 行缺少 ETF 名称`)
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new Error(`第 ${lineNumber} 行的数量必须是正整数`)
    }
    if (!Number.isSafeInteger(position) || position < 0) {
      throw new Error(`第 ${lineNumber} 行的持仓必须是非负整数`)
    }
    if (costBasis < 0) {
      throw new Error(`第 ${lineNumber} 行的成本基准不能小于 0`)
    }

    return {
      id: `${dataset.id}-${index + 1}`,
      datasetId: dataset.id,
      strategy: value('策略'),
      code,
      name,
      side,
      date,
      price,
      quantity,
      position,
      costBasis,
      profit,
      returnRate,
      createdAt: now + index
    }
  })

  if (trades.length === 0) throw new Error('CSV 文件中没有交易数据')
  return { dataset, trades }
}

function parseCsvRecords(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let fieldStarted = false
  let quoteClosed = false

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
          quoteClosed = true
        }
      } else {
        field += character
      }
      continue
    }

    if (character === ',') {
      row.push(field)
      field = ''
      fieldStarted = false
      quoteClosed = false
    } else if (character === '\r' || character === '\n') {
      row.push(field)
      if (row.some((cell) => cell.trim() !== '')) rows.push(row)
      row = []
      field = ''
      fieldStarted = false
      quoteClosed = false
      if (character === '\r' && text[index + 1] === '\n') index += 1
    } else if (quoteClosed && /\s/.test(character)) {
      continue
    } else if (quoteClosed) {
      throw new Error('CSV 文件在结束引号后包含无效内容')
    } else if (character === '"' && !fieldStarted && field.length === 0) {
      quoted = true
      fieldStarted = true
    } else if (character === '"') {
      throw new Error('CSV 文件包含无效的引号格式')
    } else {
      field += character
      fieldStarted = true
    }
  }

  if (quoted) throw new Error('CSV 文件包含未闭合的引号')
  row.push(field)
  if (row.some((cell) => cell.trim() !== '')) rows.push(row)
  return rows
}

function parseSide(value: string, lineNumber: number): TradeSide {
  if (value === '买入' || value === '买' || value.toLowerCase() === 'buy') {
    return 'buy'
  }
  if (value === '卖出' || value === '卖' || value.toLowerCase() === 'sell') {
    return 'sell'
  }
  throw new Error(`第 ${lineNumber} 行的类型必须是买入或卖出`)
}

function parseNumber(
  raw: string,
  label: string,
  lineNumber: number,
  allowEmpty = false
): number {
  if (!raw && allowEmpty) return 0
  const normalized = raw.replace(/,/g, '').trim()
  const value = Number(normalized)
  if (!normalized || !Number.isFinite(value) || (label === '价格' && value <= 0)) {
    throw new Error(`第 ${lineNumber} 行的${label}不是有效数字`)
  }
  return value
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}
