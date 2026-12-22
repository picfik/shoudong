import initSqlJs from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import {
  createEmptyDatabase,
  isLedgerDatabase,
  sortTrades,
  type LedgerDatabase
} from './database'
import { isTradeList, type Trade } from './portfolio'

const SCHEMA_VERSION = 1
let sqlPromise: ReturnType<typeof initSqlJs> | undefined

function getSql() {
  sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl })
  return sqlPromise
}

export async function createSqliteFile(
  database: LedgerDatabase = createEmptyDatabase()
): Promise<Uint8Array> {
  const SQL = await getSql()
  const sqlite = new SQL.Database()
  try {
    sqlite.run(`
      PRAGMA user_version = ${SCHEMA_VERSION};
      CREATE TABLE trades (
        id TEXT PRIMARY KEY NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        side TEXT NOT NULL,
        date TEXT NOT NULL,
        price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        note TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE deleted_trade_ids (
        id TEXT PRIMARY KEY NOT NULL
      );
    `)
    for (const trade of sortTrades(database.trades)) {
      sqlite.run(
        `INSERT INTO trades
          (id, code, name, side, date, price, quantity, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trade.id,
          trade.code,
          trade.name,
          trade.side,
          trade.date,
          trade.price,
          trade.quantity,
          trade.note,
          trade.createdAt
        ]
      )
    }
    for (const id of [...new Set(database.deletedTradeIds)].sort()) {
      sqlite.run('INSERT INTO deleted_trade_ids (id) VALUES (?)', [id])
    }
    return sqlite.export()
  } finally {
    sqlite.close()
  }
}

export async function parseSqliteFile(bytes: Uint8Array): Promise<LedgerDatabase> {
  const SQL = await getSql()
  let sqlite: InstanceType<typeof SQL.Database> | undefined
  try {
    sqlite = new SQL.Database(bytes)
    const version = sqlite.exec('PRAGMA user_version')[0]?.values[0]?.[0]
    if (version !== SCHEMA_VERSION) {
      throw new Error('SQLite 数据库版本不受支持')
    }

    const tradeRows = sqlite.exec(
      `SELECT id, code, name, side, date, price, quantity, note, created_at
       FROM trades ORDER BY date, created_at, id`
    )[0]?.values ?? []
    const trades: Trade[] = tradeRows.map((row) => ({
      id: String(row[0]),
      code: String(row[1]),
      name: String(row[2]),
      side: row[3] === 'sell' ? 'sell' : row[3] === 'buy' ? 'buy' : 'invalid',
      date: String(row[4]),
      price: Number(row[5]),
      quantity: Number(row[6]),
      note: String(row[7]),
      createdAt: Number(row[8])
    })).filter((trade): trade is Trade => trade.side !== 'invalid')
    if (!isTradeList(trades) || trades.length !== tradeRows.length) {
      throw new Error('SQLite 数据库中的交易记录格式不正确')
    }

    const deletedRows = sqlite.exec(
      'SELECT id FROM deleted_trade_ids ORDER BY id'
    )[0]?.values ?? []
    const database: LedgerDatabase = {
      version: 1,
      trades,
      deletedTradeIds: deletedRows.map((row) => String(row[0]))
    }
    if (!isLedgerDatabase(database)) {
      throw new Error('SQLite 数据库格式不正确')
    }
    return { ...database, trades: sortTrades(database.trades) }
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
