import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import initSqlJs from 'sql.js'
import {
  mergeDatabaseSnapshots,
  mergeDatabaseTrades,
  readDeletedTradeIds,
  readDatabaseTrades,
  deleteDatabaseTrade,
  replaceDatabaseTrades,
  TRADE_SCHEMA
} from '../src/lib/database.ts'

const SQL = await initSqlJs()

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

test('checked-in database is a readable, empty SQLite database', async () => {
  const bytes = await readFile(new URL('../public/trades.sqlite', import.meta.url))
  const database = new SQL.Database(bytes)
  try {
    assert.deepEqual(readDatabaseTrades(database), [])
  } finally {
    database.close()
  }
})

test('writes and reads complete trade rows from SQLite', () => {
  const database = new SQL.Database()
  database.run(TRADE_SCHEMA)
  try {
    const records = [
      trade('buy-1'),
      {
        ...trade('sell-1', 3.6),
        side: 'sell',
        createdAt: 1767225601000
      }
    ]
    replaceDatabaseTrades(database, records)
    assert.deepEqual(readDatabaseTrades(database), records)
  } finally {
    database.close()
  }
})

test('merges imported rows by id and keeps the imported version of duplicates', () => {
  const database = new SQL.Database()
  database.run(TRADE_SCHEMA)
  try {
    replaceDatabaseTrades(database, [trade('buy-1')])
    const merged = mergeDatabaseTrades(database, [
      trade('buy-1', 4),
      trade('buy-2')
    ])
    assert.deepEqual(
      merged.map(({ id, price }) => ({ id, price })),
      [
        { id: 'buy-1', price: 4 },
        { id: 'buy-2', price: 3.5 }
      ]
    )
  } finally {
    database.close()
  }
})

test('merges snapshots without restoring trades deleted on either device', () => {
  const local = new SQL.Database()
  const remote = new SQL.Database()
  local.run(TRADE_SCHEMA)
  remote.run(TRADE_SCHEMA)
  try {
    replaceDatabaseTrades(local, [trade('keep'), trade('deleted')])
    replaceDatabaseTrades(remote, [trade('deleted'), trade('remote-only')])
    deleteDatabaseTrade(remote, 'deleted')

    const merged = mergeDatabaseSnapshots(local, remote)

    assert.deepEqual(merged.map(({ id }) => id), ['keep', 'remote-only'])
    assert.deepEqual(readDeletedTradeIds(local), ['deleted'])
  } finally {
    local.close()
    remote.close()
  }
})
