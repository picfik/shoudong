import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import {
  createEmptyDatabase,
  createMigratedDatabase,
  isLedgerDatabase,
  type DailyPrice,
  type LedgerDatabase,
  type TradeDataset
} from './database'
import { isTradeList, type Trade } from './portfolio'

const SCHEMA_VERSION = 3
let sqlPromise: ReturnType<typeof initSqlJs> | undefined

function getSql() {
  sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl })
  return sqlPromise
}

type SqliteConnection = InstanceType<Awaited<ReturnType<typeof getSql>>['Database']>

export async function createSqliteFile(
  database: LedgerDatabase = createEmptyDatabase()
): Promise<Uint8Array> {
  if (!isLedgerDatabase(database)) throw new Error('SQLite 数据库格式不正确')
  const SQL = await getSql()
  const sqlite = new SQL.Database()
  try {
    sqlite.run(`
      PRAGMA user_version = ${SCHEMA_VERSION};
      CREATE TABLE datasets (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE trades (
        id TEXT PRIMARY KEY NOT NULL,
        dataset_id TEXT NOT NULL,
        strategy TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        side TEXT NOT NULL,
        date TEXT NOT NULL,
        price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        position INTEGER NOT NULL,
        cost_basis REAL NOT NULL,
        profit REAL NOT NULL,
        return_rate REAL NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE daily_prices (
        code TEXT NOT NULL,
        date TEXT NOT NULL,
        close REAL NOT NULL,
        fetched_at INTEGER NOT NULL,
        PRIMARY KEY (code, date)
      );
      CREATE TABLE deleted_trade_ids (
        id TEXT PRIMARY KEY NOT NULL
      );
      CREATE TABLE deleted_dataset_ids (
        id TEXT PRIMARY KEY NOT NULL
      );
    `)
    for (const dataset of database.datasets) {
      sqlite.run(
        'INSERT INTO datasets (id, name, kind, created_at) VALUES (?, ?, ?, ?)',
        [dataset.id, dataset.name, dataset.kind, dataset.createdAt]
      )
    }
    for (const trade of database.trades) {
      sqlite.run(
        `INSERT INTO trades
          (id, dataset_id, strategy, code, name, side, date, price, quantity,
           position, cost_basis, profit, return_rate, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trade.id,
          trade.datasetId,
          trade.strategy,
          trade.code,
          trade.name,
          trade.side,
          trade.date,
          trade.price,
          trade.quantity,
          trade.position,
          trade.costBasis,
          trade.profit,
          trade.returnRate,
          trade.createdAt
        ]
      )
    }
    for (const point of database.prices) {
      sqlite.run(
        `INSERT INTO daily_prices (code, date, close, fetched_at)
         VALUES (?, ?, ?, ?)`,
        [point.code, point.date, point.close, point.fetchedAt]
      )
    }
    for (const id of [...new Set(database.deletedTradeIds)].sort()) {
      sqlite.run('INSERT INTO deleted_trade_ids (id) VALUES (?)', [id])
    }
    for (const id of [...new Set(database.deletedDatasetIds)].sort()) {
      sqlite.run('INSERT INTO deleted_dataset_ids (id) VALUES (?)', [id])
    }
    return sqlite.export()
  } finally {
    sqlite.close()
  }
}

export async function parseSqliteFileWithVersion(
  bytes: Uint8Array
): Promise<{ database: LedgerDatabase; schemaVersion: number }> {
  const SQL = await getSql()
  let sqlite: InstanceType<typeof SQL.Database> | undefined
  try {
    sqlite = new SQL.Database(bytes)
    const version = Number(sqlite.exec('PRAGMA user_version')[0]?.values[0]?.[0] ?? 0)
    if (version === 1) {
      return { database: parseVersionOneDatabase(sqlite), schemaVersion: version }
    }
    if (version !== 2 && version !== SCHEMA_VERSION) {
      throw new Error('SQLite 数据库版本不受支持')
    }

    const datasets: TradeDataset[] = (
      sqlite.exec(
        'SELECT id, name, kind, created_at FROM datasets ORDER BY created_at, id'
      )[0]?.values ?? []
    ).map((row) => {
      if (row[2] !== 'manual' && row[2] !== 'csv') {
        throw new Error('SQLite 数据库中的数据集格式不正确')
      }
      return {
        id: String(row[0]),
        name: String(row[1]),
        kind: row[2],
        createdAt: Number(row[3])
      }
    })

    const trades = readCurrentTrades(sqlite)
    const prices: DailyPrice[] = (
      sqlite.exec(
        'SELECT code, date, close, fetched_at FROM daily_prices ORDER BY code, date'
      )[0]?.values ?? []
    ).map((row) => ({
      code: String(row[0]),
      date: String(row[1]),
      close: Number(row[2]),
      fetchedAt: Number(row[3])
    }))
    const deletedTradeIds = readDeletedIds(sqlite)
    const deletedDatasetIds =
      version === SCHEMA_VERSION ? readDeletedDatasetIds(sqlite) : []
    const database: LedgerDatabase = {
      version: 3,
      datasets,
      trades,
      prices,
      deletedTradeIds,
      deletedDatasetIds
    }
    if (!isLedgerDatabase(database)) {
      throw new Error('SQLite 数据库格式不正确')
    }
    return { database, schemaVersion: version }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('SQLite 数据库') ||
        error.message === 'SQLite 文件格式不正确或已损坏')
    ) {
      throw error
    }
    throw new Error('SQLite 文件格式不正确或已损坏')
  } finally {
    sqlite?.close()
  }
}

export async function parseSqliteFile(bytes: Uint8Array): Promise<LedgerDatabase> {
  return (await parseSqliteFileWithVersion(bytes)).database
}

function readCurrentTrades(sqlite: SqliteConnection): Trade[] {
  const rows = sqlite.exec(
    `SELECT id, dataset_id, strategy, code, name, side, date, price, quantity,
            position, cost_basis, profit, return_rate, created_at
     FROM trades ORDER BY date, created_at, id`
  )[0]?.values ?? []
  const trades: Trade[] = rows.map((row) => {
    if (row[5] !== 'buy' && row[5] !== 'sell') {
      throw new Error('SQLite 数据库中的交易记录格式不正确')
    }
    return {
      id: String(row[0]),
      datasetId: String(row[1]),
      strategy: String(row[2]),
      code: String(row[3]),
      name: String(row[4]),
      side: row[5],
      date: String(row[6]),
      price: Number(row[7]),
      quantity: Number(row[8]),
      position: Number(row[9]),
      costBasis: Number(row[10]),
      profit: Number(row[11]),
      returnRate: Number(row[12]),
      createdAt: Number(row[13])
    }
  })
  if (!isTradeList(trades)) {
    throw new Error('SQLite 数据库中的交易记录格式不正确')
  }
  return trades
}

function parseVersionOneDatabase(sqlite: SqliteConnection): LedgerDatabase {
  const rows = sqlite.exec(
    `SELECT id, code, name, side, date, price, quantity, note, created_at
     FROM trades ORDER BY date, created_at, id`
  )[0]?.values ?? []
  const trades = rows.map((row) => ({
    id: String(row[0]),
    code: String(row[1]),
    name: String(row[2]),
    side: row[3] === 'sell' ? 'sell' : row[3] === 'buy' ? 'buy' : 'invalid',
    date: String(row[4]),
    price: Number(row[5]),
    quantity: Number(row[6]),
    note: String(row[7]),
    createdAt: Number(row[8])
  }))
  const database = createMigratedDatabase(trades, readDeletedIds(sqlite))
  if (trades.length !== rows.length) {
    throw new Error('SQLite 数据库中的交易记录格式不正确')
  }
  return database
}

function readDeletedIds(sqlite: SqliteConnection): string[] {
  return (
    sqlite.exec('SELECT id FROM deleted_trade_ids ORDER BY id')[0]?.values ?? []
  ).map((row) => String(row[0]))
}

function readDeletedDatasetIds(sqlite: SqliteConnection): string[] {
  return (
    sqlite.exec('SELECT id FROM deleted_dataset_ids ORDER BY id')[0]?.values ?? []
  ).map((row) => String(row[0]))
}
