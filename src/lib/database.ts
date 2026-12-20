import type { Database } from 'sql.js'
import { isTradeList, type Trade } from './portfolio.ts'

export const TRADE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS trades (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL CHECK(length(code) = 6),
    name TEXT NOT NULL,
    side TEXT NOT NULL CHECK(side IN ('buy', 'sell')),
    date TEXT NOT NULL,
    price REAL NOT NULL CHECK(price > 0),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS trades_code_date
    ON trades(code, date, created_at);
  CREATE TABLE IF NOT EXISTS deleted_trades (
    id TEXT PRIMARY KEY NOT NULL,
    deleted_at INTEGER NOT NULL
  );
`

export function readDatabaseTrades(database: Database): Trade[] {
  const statement = database.prepare(
    `SELECT id, code, name, side, date, price, quantity, note, created_at
     FROM trades ORDER BY date, created_at`
  )
  const rows: unknown[] = []
  try {
    while (statement.step()) {
      const row = statement.getAsObject()
      rows.push({
        id: row.id,
        code: row.code,
        name: row.name,
        side: row.side,
        date: row.date,
        price: row.price,
        quantity: row.quantity,
        note: row.note,
        createdAt: row.created_at
      })
    }
  } finally {
    statement.free()
  }
  if (!isTradeList(rows)) {
    throw new Error('SQLite 交易记录格式不正确，数据库未加载')
  }
  return rows
}

export function replaceDatabaseTrades(database: Database, trades: Trade[]): void {
  if (!isTradeList(trades)) {
    throw new Error('交易记录格式不正确，未保存到 SQLite')
  }

  database.run('BEGIN')
  try {
    replaceDatabaseTradesWithinTransaction(database, trades)
    database.run('COMMIT')
  } catch (error) {
    database.run('ROLLBACK')
    throw error
  }
}

function replaceDatabaseTradesWithinTransaction(
  database: Database,
  trades: Trade[]
): void {
  database.run('DELETE FROM trades')
  const statement = database.prepare(
    `INSERT INTO trades
      (id, code, name, side, date, price, quantity, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  try {
    for (const trade of trades) {
      statement.run([
        trade.id,
        trade.code,
        trade.name,
        trade.side,
        trade.date,
        trade.price,
        trade.quantity,
        trade.note,
        trade.createdAt
      ])
    }
  } finally {
    statement.free()
  }
}

export function mergeDatabaseTrades(
  database: Database,
  importedTrades: Trade[]
): Trade[] {
  if (!isTradeList(importedTrades)) {
    throw new Error('导入的 SQLite 交易记录格式不正确')
  }

  const merged = new Map(
    readDatabaseTrades(database).map((trade) => [trade.id, trade])
  )
  for (const trade of importedTrades) merged.set(trade.id, trade)
  const deletedIds = new Set(readDeletedTradeIds(database))
  return [...merged.values()].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      first.createdAt - second.createdAt
  ).filter((trade) => !deletedIds.has(trade.id))
}

export function readDeletedTradeIds(database: Database): string[] {
  const statement = database.prepare('SELECT id FROM deleted_trades ORDER BY id')
  const ids: string[] = []
  try {
    while (statement.step()) {
      const row = statement.getAsObject()
      if (typeof row.id !== 'string') {
        throw new Error('SQLite 删除记录格式不正确，数据库未加载')
      }
      ids.push(row.id)
    }
  } finally {
    statement.free()
  }
  return ids
}

export function replaceDeletedTradeIds(
  database: Database,
  ids: string[]
): void {
  database.run('DELETE FROM deleted_trades')
  const statement = database.prepare(
    'INSERT INTO deleted_trades (id, deleted_at) VALUES (?, ?)'
  )
  try {
    for (const id of ids) statement.run([id, Date.now()])
  } finally {
    statement.free()
  }
}

export function deleteDatabaseTrade(database: Database, id: string): void {
  database.run('BEGIN')
  try {
    database.run('DELETE FROM trades WHERE id = ?', [id])
    database.run(
      'INSERT OR REPLACE INTO deleted_trades (id, deleted_at) VALUES (?, ?)',
      [id, Date.now()]
    )
    database.run('COMMIT')
  } catch (error) {
    database.run('ROLLBACK')
    throw error
  }
}

export function mergeDatabaseSnapshots(
  database: Database,
  importedDatabase: Database
): Trade[] {
  const deletedIds = new Set([
    ...readDeletedTradeIds(database),
    ...readDeletedTradeIds(importedDatabase)
  ])
  const merged = new Map(
    readDatabaseTrades(database).map((trade) => [trade.id, trade])
  )
  for (const trade of readDatabaseTrades(importedDatabase)) {
    merged.set(trade.id, trade)
  }
  const trades = [...merged.values()]
    .filter((trade) => !deletedIds.has(trade.id))
    .sort(
      (first, second) =>
        first.date.localeCompare(second.date) ||
        first.createdAt - second.createdAt
    )

  database.run('BEGIN')
  try {
    replaceDatabaseTradesWithinTransaction(database, trades)
    replaceDeletedTradeIds(database, [...deletedIds].sort())
    database.run('COMMIT')
  } catch (error) {
    database.run('ROLLBACK')
    throw error
  }
  return trades
}
