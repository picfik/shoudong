import { mkdir, writeFile } from 'node:fs/promises'
import initSqlJs from 'sql.js'
import { TRADE_SCHEMA } from '../src/lib/database.ts'

const SQL = await initSqlJs()
const database = new SQL.Database()
database.run(TRADE_SCHEMA)
const outputPath = new URL('../public/trades.sqlite', import.meta.url)
await mkdir(new URL('../public/', import.meta.url), { recursive: true })
await writeFile(outputPath, database.export())
database.close()
console.log(`Created ${outputPath.pathname}`)
