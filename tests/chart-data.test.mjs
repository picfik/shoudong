import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateMovingAverages } from '../src/lib/chart-data.ts'

test('calculates moving averages over trading days in chronological order', () => {
  const prices = Array.from({ length: 200 }, (_, index) => ({
    code: '510300',
    date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
    close: index + 1,
    fetchedAt: 1
  })).reverse()

  const points = calculateMovingAverages(prices)
  const last = points.at(-1)

  assert.equal(points.length, 200)
  assert.equal(points[0].ma5, null)
  assert.equal(last.ma5, 198)
  assert.equal(last.ma20, 190.5)
  assert.equal(last.ma60, 170.5)
  assert.equal(last.ma200, 100.5)
})
