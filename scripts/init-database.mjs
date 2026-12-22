import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'

const wasmPath = fileURLToPath(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url)
)
const SQL = await initSqlJs({ locateFile: () => wasmPath })
const sqlite = new SQL.Database()
sqlite.run(`
  PRAGMA user_version = 1;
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

const outputUrl = new URL('../public/trades.sqlite', import.meta.url)
await mkdir(new URL('../public/', import.meta.url), { recursive: true })
await writeFile(outputUrl, sqlite.export())
sqlite.close()
console.log(`Created ${fileURLToPath(outputUrl)}`)
