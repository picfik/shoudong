import { mkdir, writeFile } from 'node:fs/promises'

const database = { version: 1, trades: [], deletedTradeIds: [] }
const outputPath = new URL('../public/trades.json', import.meta.url)
await mkdir(new URL('../public/', import.meta.url), { recursive: true })
await writeFile(outputPath, `${JSON.stringify(database, null, 2)}\n`)
console.log(`Created ${outputPath.pathname}`)
