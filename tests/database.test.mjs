import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'
import test from 'node:test'
import {
  addTradeToDatabase,
  createEmptyDatabase,
  deleteTradeFromDatabase,
  isLedgerDatabase,
  mergeDatabases,
  parseLegacyJsonDatabase
} from '../src/lib/database.ts'

const wasmPath = fileURLToPath(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url)
)
const SQL = await initSqlJs({ locateFile: () => wasmPath })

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

test('checked-in database is a valid, empty SQLite database', async () => {
  const bytes = await readFile(new URL('../public/trades.sqlite', import.meta.url))
  assert.equal(bytes.subarray(0, 16).toString(), 'SQLite format 3\u0000')

  const sqlite = new SQL.Database(new Uint8Array(bytes))
  try {
    assert.equal(sqlite.exec('PRAGMA user_version')[0].values[0][0], 1)
    assert.deepEqual(sqlite.exec('SELECT * FROM trades')[0]?.values ?? [], [])
    assert.deepEqual(
      sqlite.exec('SELECT * FROM deleted_trade_ids')[0]?.values ?? [],
      []
    )
  } finally {
    sqlite.close()
  }
})

test('validates ledger snapshots and imports legacy JSON for migration', () => {
  assert.equal(isLedgerDatabase(createEmptyDatabase()), true)
  assert.equal(isLedgerDatabase({ version: 2, trades: [], deletedTradeIds: [] }), false)
  assert.deepEqual(parseLegacyJsonDatabase(JSON.stringify([trade('buy-1')])), {
    ...createEmptyDatabase(),
    trades: [trade('buy-1')]
  })
  assert.throws(() => parseLegacyJsonDatabase('not json'), /有效的 JSON/)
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
