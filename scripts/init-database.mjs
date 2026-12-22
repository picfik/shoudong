import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'

const wasmPath = fileURLToPath(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url)
)
const SQL = await initSqlJs({ locateFile: () => wasmPath })
const sqlite = new SQL.Database()
sqlite.run(`
  PRAGMA user_version = 3;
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
sqlite.run(
  `INSERT INTO datasets (id, name, kind, created_at)
   VALUES ('manual', '手动录入', 'manual', 0)`
)

const outputUrl = new URL('../public/trades.sqlite', import.meta.url)
await mkdir(new URL('../public/', import.meta.url), { recursive: true })
await writeFile(outputUrl, sqlite.export())
sqlite.close()
console.log(`Created ${fileURLToPath(outputUrl)}`)
