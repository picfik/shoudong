import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'
import test from 'node:test'
import {
  addTradeToDatabase,
  addPricesToDatabase,
  createEmptyDatabase,
  deleteCsvDatasetFromDatabase,
  deleteTradeFromDatabase,
  isLedgerDatabase,
  ledgerDatabasesEqual,
  mergeDatabases,
  parseLegacyJsonDatabase
} from '../src/lib/database.ts'

const wasmPath = fileURLToPath(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url)
)
const SQL = await initSqlJs({ locateFile: () => wasmPath })

const trade = (id, price = 3.5) => ({
  id,
  datasetId: 'manual',
  strategy: '',
  code: '510300',
  name: '沪深300ETF',
  side: 'buy',
  date: '2026-01-01',
  price,
  quantity: 100,
  position: 100,
  costBasis: price,
  profit: 0,
  returnRate: 0,
  createdAt: 1767225600000
})

test('checked-in database uses the current dataset and market-price schema', async () => {
  const bytes = await readFile(new URL('../public/trades.sqlite', import.meta.url))
  assert.equal(bytes.subarray(0, 16).toString(), 'SQLite format 3\u0000')

  const sqlite = new SQL.Database(new Uint8Array(bytes))
  try {
    assert.equal(sqlite.exec('PRAGMA user_version')[0].values[0][0], 3)
    assert.deepEqual(
      sqlite.exec('SELECT id, name, kind FROM datasets')[0].values,
      [['manual', '手动录入', 'manual']]
    )
    assert.deepEqual(sqlite.exec('SELECT * FROM trades')[0]?.values ?? [], [])
    assert.deepEqual(sqlite.exec('SELECT * FROM daily_prices')[0]?.values ?? [], [])
    assert.deepEqual(
      sqlite.exec('SELECT * FROM deleted_trade_ids')[0]?.values ?? [],
      []
    )
    assert.deepEqual(
      sqlite.exec('SELECT * FROM deleted_dataset_ids')[0]?.values ?? [],
      []
    )
  } finally {
    sqlite.close()
  }
})

test('validates ledger snapshots and imports legacy JSON for migration', () => {
  assert.equal(isLedgerDatabase(createEmptyDatabase()), true)
  assert.equal(isLedgerDatabase({ version: 1, trades: [], deletedTradeIds: [] }), false)
  assert.deepEqual(parseLegacyJsonDatabase(JSON.stringify([trade('buy-1')])), {
    ...createEmptyDatabase(),
    trades: [trade('buy-1')]
  })
  assert.throws(() => parseLegacyJsonDatabase('not json'), /有效的 JSON/)
})

test('migrates legacy version-one snapshots and maps notes to strategies', () => {
  const legacyTrade = { ...trade('legacy-buy'), note: '趋势策略' }
  delete legacyTrade.datasetId
  delete legacyTrade.strategy
  delete legacyTrade.position
  delete legacyTrade.costBasis
  delete legacyTrade.profit
  delete legacyTrade.returnRate

  const migrated = parseLegacyJsonDatabase(JSON.stringify({
    version: 1,
    trades: [legacyTrade],
    deletedTradeIds: []
  }))

  assert.equal(migrated.version, 3)
  assert.equal(migrated.trades[0].datasetId, 'manual')
  assert.equal(migrated.trades[0].strategy, '趋势策略')
  assert.equal(migrated.trades[0].position, 100)
})

test('migrates version-two JSON snapshots to the current dataset tombstone schema', () => {
  const legacy = { ...createEmptyDatabase(), version: 2 }
  delete legacy.deletedDatasetIds

  const migrated = parseLegacyJsonDatabase(JSON.stringify(legacy))

  assert.equal(migrated.version, 3)
  assert.deepEqual(migrated.deletedDatasetIds, [])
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

test('compares database snapshots without depending on object identity', () => {
  const database = createEmptyDatabase()
  addTradeToDatabase(database, trade('same'))
  const equivalent = mergeDatabases(createEmptyDatabase(), database)

  assert.notEqual(database, equivalent)
  assert.equal(ledgerDatabasesEqual(database, equivalent), true)

  equivalent.trades[0] = { ...equivalent.trades[0], profit: 10 }
  assert.equal(ledgerDatabasesEqual(database, equivalent), false)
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

test('deletes every trade in one CSV dataset and records dataset/trade tombstones', () => {
  const local = createEmptyDatabase()
  const dataset = {
    id: 'csv-file-1',
    name: 'trades.csv',
    kind: 'csv',
    createdAt: 1767225600000
  }
  local.datasets.push(dataset)
  addTradeToDatabase(local, {
    ...trade('csv-row-1'),
    datasetId: dataset.id
  })
  addTradeToDatabase(local, {
    ...trade('csv-row-2'),
    datasetId: dataset.id
  })
  deleteCsvDatasetFromDatabase(local, dataset.id)

  const remote = createEmptyDatabase()
  remote.datasets.push(dataset)
  addTradeToDatabase(remote, {
    ...trade('csv-row-1'),
    datasetId: dataset.id
  })
  addTradeToDatabase(remote, {
    ...trade('csv-row-2'),
    datasetId: dataset.id
  })
  addTradeToDatabase(remote, {
    ...trade('csv-row-from-another-device'),
    datasetId: dataset.id
  })

  const merged = mergeDatabases(local, remote)

  assert.deepEqual(merged.trades, [])
  assert.deepEqual(merged.datasets.map(({ id }) => id), ['manual'])
  assert.deepEqual(merged.deletedTradeIds, ['csv-row-1', 'csv-row-2'])
  assert.deepEqual(merged.deletedDatasetIds, [dataset.id])
})

test('merges datasets and keeps the freshest daily price per ETF date', () => {
  const local = createEmptyDatabase()
  const csvDataset = {
    id: 'csv-file-1',
    name: '1.csv',
    kind: 'csv',
    createdAt: 1767225600000
  }
  local.datasets.push(csvDataset)
  addPricesToDatabase(local, [
    { code: '510300', date: '2026-01-01', close: 4.1, fetchedAt: 10 }
  ])
  const remote = createEmptyDatabase()
  remote.datasets.push(csvDataset)
  addPricesToDatabase(remote, [
    { code: '510300', date: '2026-01-01', close: 4.2, fetchedAt: 20 }
  ])

  const merged = mergeDatabases(local, remote)

  assert.deepEqual(merged.datasets.map(({ id }) => id), ['manual', 'csv-file-1'])
  assert.deepEqual(merged.prices, [
    { code: '510300', date: '2026-01-01', close: 4.2, fetchedAt: 20 }
  ])
})
