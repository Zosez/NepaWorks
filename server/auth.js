import crypto from 'node:crypto'

const SESSION_MS = 12 * 3600e3
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64e6 }, (e, k) => (e ? no(e) : ok(k))))

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16)
  return `${salt.toString('hex')}:${(await scrypt(pw, salt)).toString('hex')}`
}
async function verify(pw, stored) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'))
  return crypto.timingSafeEqual(await scrypt(pw, salt), hash)
}
const DUMMY = await hashPassword(crypto.randomBytes(16).toString('hex'))

export function createAuth(db) {
  const fails = new Map() // "ip|username" -> { n, until }
  // Counts tries within 10 minutes. Counted before any slow check, so parallel guesses cannot slip past.
  const tooMany = (key, max) => {
    const now = Date.now(), f = fails.get(key), n = f && f.until > now ? f.n : 0
    if (n >= max) return true
    if (fails.size > 5000) fails.clear()
    fails.set(key, { n: n + 1, until: now + 600e3 })
    return false
  }
  return {
    tooMany,
    async changePassword(user, token, current, next) {
      const key = `pw|${user.id}`
      if (tooMany(key, 5)) return { error: 'Too many tries. Wait 10 minutes and try again.', status: 429 }
      const { password_hash: old } = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id)
      if (!(await verify(current, old))) return { error: 'Your current password is wrong.', status: 400 }
      if (current === next) return { error: 'Choose a password you are not using now.', status: 400 }
      fails.delete(key)
      db.prepare('UPDATE users SET password_hash = ?, starter_password = 0 WHERE id = ?').run(await hashPassword(next), user.id)
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, sha(token)) // log out other devices
      return {}
    },
    async login(username, password, ip) {
      const key = `${ip}|${username.toLowerCase()}`, now = Date.now()
      if (tooMany(key, 5)) return { error: 'Too many tries. Wait 10 minutes and try again.', status: 429 }
      const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
      const ok = await verify(password, u?.password_hash || DUMMY) // same work either way
      if (!u || !u.password_hash || !ok || !u.active) return { error: 'Wrong username or password.', status: 401 }
      fails.delete(key)
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now)
      const token = crypto.randomBytes(32).toString('base64url')
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), u.id, now + SESSION_MS)
      return { token, maxAge: SESSION_MS / 1000 }
    },
    user(token) {
      if (!token) return null
      const now = Date.now()
      const u = db.prepare(`SELECT u.id, u.name, u.username, u.role, u.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha(token), now)
      if (u && now - (u.last_seen_at || 0) > 30e3) db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, u.id)
      return u || null
    },
    logout: (token) => token && db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token)),
  }
}
