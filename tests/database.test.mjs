import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  addTradeToDatabase,
  createEmptyDatabase,
  deleteTradeFromDatabase,
  isJsonDatabase,
  mergeDatabases,
  parseJsonDatabase,
  serializeJsonDatabase
} from '../src/lib/database.ts'

const trade = (id, price = 3.5) => ({
  id,
  code: '510300',
  name: '沪深300ETF',
  side: 'buy',
  date: '2026-01-01',
  price,
  quantity: 100,
  note: '',
  createdAt: 1767225600000
})

test('checked-in database is a valid, empty JSON database', async () => {
  const text = await readFile(new URL('../public/trades.json', import.meta.url), 'utf8')
  const database = parseJsonDatabase(text)
  assert.deepEqual(database, createEmptyDatabase())
})

test('serializes and parses a database with trades', () => {
  const database = createEmptyDatabase()
  addTradeToDatabase(database, trade('buy-1'))
  const parsed = parseJsonDatabase(serializeJsonDatabase(database))
  assert.deepEqual(parsed, database)
})

test('rejects malformed databases', () => {
  assert.equal(isJsonDatabase({ version: 1, trades: [], deletedTradeIds: [] }), true)
  assert.equal(isJsonDatabase({ version: 2, trades: [], deletedTradeIds: [] }), false)
  assert.equal(isJsonDatabase({ version: 1, trades: {}, deletedTradeIds: [] }), false)
  assert.throws(() => parseJsonDatabase('not json'), /有效的 JSON/)
})

test('merges trades by id and keeps the imported version of duplicates', () => {
  const base = createEmptyDatabase()
  addTradeToDatabase(base, trade('buy-1'))
  const imported = createEmptyDatabase()
  addTradeToDatabase(imported, trade('buy-1', 4))
  addTradeToDatabase(imported, trade('buy-2'))

  const merged = mergeDatabases(base, imported)

  assert.deepEqual(
    merged.trades.map(({ id, price }) => ({ id, price })),
    [
      { id: 'buy-1', price: 4 },
      { id: 'buy-2', price: 3.5 }
    ]
  )
})

test('merges snapshots without restoring trades deleted on either device', () => {
  const local = createEmptyDatabase()
  addTradeToDatabase(local, trade('keep'))
  addTradeToDatabase(local, trade('deleted'))
  const remote = createEmptyDatabase()
  addTradeToDatabase(remote, trade('deleted'))
  addTradeToDatabase(remote, trade('remote-only'))
  deleteTradeFromDatabase(remote, 'deleted')

  const merged = mergeDatabases(local, remote)

  assert.deepEqual(merged.trades.map(({ id }) => id), ['keep', 'remote-only'])
  assert.deepEqual(merged.deletedTradeIds, ['deleted'])
})

test('deleting a trade records a tombstone', () => {
  const database = createEmptyDatabase()
  addTradeToDatabase(database, trade('buy-1'))
  assert.deepEqual(deleteTradeFromDatabase(database, 'buy-1'), [])
  assert.deepEqual(database.deletedTradeIds, ['buy-1'])
})
