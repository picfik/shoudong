import assert from 'node:assert/strict'
import test from 'node:test'
import { calculatePortfolio } from '../src/lib/portfolio.ts'

const buy = (id, date, price, quantity) => ({
  id,
  code: '510300',
  name: '沪深300ETF',
  side: 'buy',
  date,
  price,
  quantity,
  note: '',
  createdAt: Date.parse(`${date}T08:00:00Z`)
})

const sell = (id, date, price, quantity) => ({
  ...buy(id, date, price, quantity),
  side: 'sell'
})

test('aggregates all buys into one full-position closure', () => {
  const portfolio = calculatePortfolio([
    buy('buy-1', '2026-01-01', 10, 1000),
    buy('buy-2', '2026-02-01', 20, 500),
    sell('sell-1', '2026-02-28', 16, 1500)
  ])

  assert.equal(portfolio.closedCount, 1)
  assert.equal(portfolio.cycles[0].buyAmount, 20_000)
  assert.equal(portfolio.cycles[0].sellAmount, 24_000)
  assert.equal(portfolio.cycles[0].profit, 4_000)
  assert.equal(portfolio.totalReturn, 0.2)
  assert.equal(portfolio.winRate, 1)
  assert.equal(portfolio.positions.length, 0)
})

test('keeps unsold holdings open and excludes them from realized returns', () => {
  const portfolio = calculatePortfolio([
    buy('buy-1', '2026-01-01', 10, 1000),
    buy('buy-2', '2026-02-01', 12, 500)
  ])

  assert.equal(portfolio.closedCount, 0)
  assert.equal(portfolio.totalProfit, 0)
  assert.equal(portfolio.positions[0].quantity, 1500)
  assert.equal(portfolio.positions[0].cost, 16_000)
})

test('starts a new closure after a full sale', () => {
  const portfolio = calculatePortfolio([
    buy('buy-1', '2026-01-01', 10, 1000),
    sell('sell-1', '2026-01-11', 9, 1000),
    buy('buy-2', '2026-01-12', 8, 1000)
  ])

  assert.equal(portfolio.closedCount, 1)
  assert.equal(portfolio.cycles[0].profit, -1000)
  assert.equal(portfolio.winRate, 0)
  assert.equal(portfolio.positions[0].averageCost, 8)
})

test('realizes partial sales while keeping the remaining position open', () => {
  const portfolio = calculatePortfolio([
    buy('buy-1', '2026-01-01', 10, 1000),
    sell('sell-1', '2026-01-11', 12, 500)
  ])

  assert.equal(portfolio.closedCount, 1)
  assert.equal(portfolio.cycles[0].profit, 1000)
  assert.equal(portfolio.positions[0].quantity, 500)
  assert.equal(portfolio.positions[0].averageCost, 10)
})

test('uses recorded spreadsheet profit and return values for imported datasets', () => {
  const spreadsheetSale = {
    ...sell('sell-1', '2026-01-11', 12, 100),
    costBasis: 10,
    profit: 175,
    returnRate: 0.175
  }
  const portfolio = calculatePortfolio([
    buy('buy-1', '2026-01-01', 10, 100),
    spreadsheetSale
  ], true)

  assert.equal(portfolio.totalProfit, 175)
  assert.equal(portfolio.totalReturn, 0.175)
  assert.equal(portfolio.cycles[0].profit, 175)
})
