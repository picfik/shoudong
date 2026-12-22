import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTradeCsv } from '../src/lib/csv-import.ts'

const header = '策略,代码,名称,日期,类型,价格,数量,持仓,成本基准,盈亏,收益率%'

test('imports quoted UTF-8 CSV rows and converts percentage values', () => {
  const csv = `\uFEFF${header}\r\n"趋势,回踩",159995,芯片ETF华夏,2026-01-02,买入,0.5937,100,100,0.5937,0,0\r\n策略0,159995,芯片ETF华夏,2026-01-03,卖出,0.6500,100,0,0.5937,5.63,9.49`
  const { dataset, trades } = parseTradeCsv(csv, '样例.csv', 1000)

  assert.equal(dataset.name, '样例.csv')
  assert.equal(dataset.kind, 'csv')
  assert.equal(trades.length, 2)
  assert.equal(trades[0].strategy, '趋势,回踩')
  assert.equal(trades[0].datasetId, dataset.id)
  assert.equal(trades[0].price, 0.5937)
  assert.equal(trades[1].side, 'sell')
  assert.equal(trades[1].position, 0)
  assert.equal(trades[1].returnRate, 0.0949)
})

test('rejects invalid headers, row values, and malformed quoting', () => {
  assert.throws(() => parseTradeCsv('代码,名称\n159995,芯片', 'bad.csv'), /缺少必需列/)
  assert.throws(
    () => parseTradeCsv(`${header}\n策略0,159995,芯片,2026-02-30,买入,0.5,100,100,0.5,0,0`, 'bad.csv'),
    /日期格式无效/
  )
  assert.throws(
    () => parseTradeCsv(`${header}\n"策略0,159995,芯片,2026-01-01,买入,0.5,100,100,0.5,0,0`, 'bad.csv'),
    /未闭合的引号/
  )
})
