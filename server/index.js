import path from 'node:path'
import { openDb, importFirstLeads } from './db.js'
import { createApp } from './app.js'
import { ensureAdmin } from './seed.js'

const root = path.resolve(import.meta.dirname, '..')
const db = openDb(process.env.DB_FILE || path.join(root, 'data/app.db'))
importFirstLeads(db, path.join(root, 'web/src/data/hotels.json'))
await ensureAdmin(db)

const { server, scraper } = createApp(db)
scraper.recover()
setInterval(scraper.tick, 30e3)
const port = Number(process.env.PORT) || 3000, host = process.env.HOST || '127.0.0.1'
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Set PORT to another number.` : e.message); process.exit(1) })
server.listen(port, host, () => console.log(`Open http://${host}:${port}`))
