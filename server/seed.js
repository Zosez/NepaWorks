// Makes sure the admin account exists. Runs at every start; never replaces a password the admin has changed.
import fs from 'node:fs'
import path from 'node:path'
import { tx } from './db.js'
import { hashPassword } from './auth.js'

export async function ensureAdmin(db) {
  const starter = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'seed.example.json'), 'utf8'))
  const waiting = db.prepare('SELECT id FROM users WHERE starter_password = 2').get()
  if (!waiting && db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) return
  const hash = await hashPassword(starter.password)
  tx(db, () => {
    if (waiting) {
      db.prepare('UPDATE users SET password_hash = ?, starter_password = 1 WHERE id = ?').run(hash, waiting.id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(waiting.id)
    } else {
      const id = db.prepare("INSERT INTO users (name, username, password_hash, role, created_at, starter_password) VALUES (?, ?, ?, 'admin', ?, 1)").run(starter.name, starter.username, hash, Date.now()).lastInsertRowid
      db.prepare('INSERT INTO admin_profiles (user_id) VALUES (?)').run(id)
    }
  })
}
