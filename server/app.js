// HTTP API. Roles are checked here for every request; the page is only a view.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createAuth, hashPassword } from './auth.js'
import { createScraper, nextRun } from './scrape.js'
import { createRoads } from './roads.js'
import { tx, MAX_LEADS } from './db.js'
import { Problem, locations, confirmRoute, manualAssign, releaseLead, finishVisit, reopenVisit, setAvailable, repDay } from './assign.js'

const WEB = path.resolve(import.meta.dirname, '../web')
const RESULTS = ['Interested', 'Follow up', 'Not interested']
const bad = (m) => { throw new Problem(400, m) }

// ---------- input checks ----------
const text = (v, label, max, min = 1) => {
  if (typeof v !== 'string') bad(`${label} is missing.`)
  const s = v.trim()
  if (/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(s)) bad(`${label} contains characters that are not allowed.`)
  if (s.length < min) bad(min > 1 ? `${label} needs at least ${min} characters.` : `${label} is missing.`)
  if (s.length > max) bad(`${label} can have at most ${max} characters.`)
  return s
}
const oneOf = (v, list, label) => (list.includes(v) ? v : bad(`Choose a valid ${label}.`))
const username = (v) => { const s = text(v, 'Username', 40, 3); return /^[\w.-]+$/.test(s) ? s : bad('Username can use letters, numbers, dots, dashes and underscores.') }
// Passwords are never trimmed: what you type at sign-up is exactly what works at login.
const secret = (v, label) => (typeof v === 'string' && v && v.length <= 200 ? v : bad(`${label} is missing or too long.`))
const password = (v) => {
  if (typeof v !== 'string' || v.length < 8) bad('Password needs at least 8 characters.')
  if (v.length > 200) bad('Password can have at most 200 characters.')
  return v.trim() ? v : bad('Password cannot be only spaces.')
}
const personName = (v) => { const s = text(v, 'Name', 100, 2); return /\p{L}/u.test(s) ? s : bad('Name needs at least one letter.') }
const phone = (v) => { const s = text(v ?? '', 'Phone', 40, 0); return !s || (/^\+?[\d\s().-]+$/.test(s) && s.replace(/\D/g, '').length >= 7 && s.replace(/\D/g, '').length <= 15) ? s : bad('Phone needs 7 to 15 digits, such as 98XXXXXXXX or +977 98XXXXXXXX.') }
const email = (v) => { const s = text(v, 'Email', 200, 0); return !s || /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(s) ? s : bad('Enter a valid email, such as name@hotel.com.') }
const hours = (v) => (typeof v === 'number' && v >= 1 && v <= 8 && Number.isInteger(v * 2) ? v : bad('Enter working hours from 1 to 8, in half-hour steps.'))
const website = (v) => { const s = text(v, 'Website', 300, 0); return !s || /^https?:\/\/\S+$/i.test(s) ? s : bad('Website must start with http:// or https://.') }

export function createApp(db, { fetchLeads, fetchRoad } = {}) {
  const roadFor = createRoads(fetchRoad)
  const auth = createAuth(db)
  // Pages are read once at start, so a newer page can never run against older server code.
  const pages = Object.fromEntries(['dist-portal/portal.html', 'dist/index.html'].map((f) => [f, fs.existsSync(path.join(WEB, f)) ? fs.readFileSync(path.join(WEB, f)) : null]))
  const scraper = createScraper(db, fetchLeads)
  const lead = (id) => db.prepare('SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL').get(id) || (() => { throw new Problem(404, 'Lead not found.') })()
  const rep = (id) => db.prepare("SELECT u.id FROM users u JOIN rep_profiles p ON p.user_id = u.id WHERE u.id = ? AND u.deleted_at IS NULL").get(id) || (() => { throw new Problem(404, 'Representative not found.') })()
  const addRemark = (leadId, user, body) => db.prepare('INSERT INTO lead_remarks (lead_id, author_id, body, created_at) VALUES (?, ?, ?, ?)').run(leadId, user, text(body, 'Remark', 1000), Date.now())
  const unique = (e) => { if (/UNIQUE.*username/.test(e.message)) throw new Problem(409, 'That username is taken.'); throw e }

  const reps = () => db.prepare(`SELECT u.id, u.name, u.username, u.active, u.last_seen_at, p.phone, p.available, r.start, r.destination, r.hours, r.status route_status,
      (SELECT COUNT(*) FROM assignments a WHERE a.rep_id = u.id AND a.status = 'active') active_leads,
      (SELECT COUNT(*) FROM assignments a WHERE a.rep_id = u.id AND a.status = 'done') done_leads
    FROM users u JOIN rep_profiles p ON p.user_id = u.id LEFT JOIN routes r ON r.rep_id = u.id AND r.ended_at IS NULL WHERE u.deleted_at IS NULL ORDER BY u.name`).all()

  const freeLeads = (id) => { // gives a rep's unfinished leads back
    const now = Date.now()
    db.prepare("UPDATE assignments SET status = 'released', slot = NULL, ended_at = ? WHERE rep_id = ? AND status = 'active'").run(now, id)
    db.prepare('UPDATE routes SET ended_at = ? WHERE rep_id = ? AND ended_at IS NULL').run(now, id)
  }
  const createRep = async (b) => {
    const name = personName(b.name), un = username(b.username), tel = phone(b.phone), hash = await hashPassword(password(b.password))
    try {
      tx(db, () => {
        const id = db.prepare("INSERT INTO users (name, username, password_hash, role, created_at) VALUES (?, ?, ?, 'rep', ?)").run(name, un, hash, Date.now()).lastInsertRowid
        db.prepare('INSERT INTO rep_profiles (user_id, phone) VALUES (?, ?)').run(id, tel)
      })
    } catch (e) { unique(e) }
    return un
  }
  const myLead = (c, id) => { if (!repDay(db, c.user.id).leads.some((l) => l.id === id)) throw new Problem(404, 'Lead not found.') }
  const profile = (u) => {
    const base = db.prepare('SELECT name, username, role, created_at, starter_password = 1 starter FROM users WHERE id = ?').get(u.id)
    if (u.role === 'admin') return { ...base, ...db.prepare('SELECT phone, job_title FROM admin_profiles WHERE user_id = ?').get(u.id) }
    const results = Object.fromEntries(db.prepare("SELECT result, COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'done' GROUP BY result").all(u.id).map((r) => [r.result, r.n]))
    return { ...base, ...db.prepare('SELECT phone, available FROM rep_profiles WHERE user_id = ?').get(u.id), results }
  }

  // [method, path, role, handler]. Numbers in the path arrive as arguments.
  const routes = [
    ['GET', /^\/api\/locations$/, 'any', () => locations(db)],

    ['GET', /^\/api\/profile$/, 'any', (c) => profile(c.user)],
    ['PATCH', /^\/api\/profile$/, 'any', (c) => {
      const b = c.body, admin = c.user.role === 'admin'
      const name = personName(b.name), tel = phone(b.phone), job = admin ? text(b.job_title ?? '', 'Job title', 100, 0) : ''
      tx(db, () => {
        db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, c.user.id)
        if (admin) db.prepare('UPDATE admin_profiles SET phone = ?, job_title = ? WHERE user_id = ?').run(tel, job, c.user.id)
        else db.prepare('UPDATE rep_profiles SET phone = ? WHERE user_id = ?').run(tel, c.user.id)
      })
      return profile(c.user)
    }],
    ['POST', /^\/api\/profile\/password$/, 'any', async (c) => {
      const r = await auth.changePassword(c.user, c.token, secret(c.body.current, 'Current password'), password(c.body.next))
      if (r.error) throw new Problem(r.status, r.error)
    }],

    ['PUT', /^\/api\/my\/availability$/, 'rep', (c) => {
      if (typeof c.body.available !== 'boolean') bad('Choose available or unavailable.')
      setAvailable(db, c.user.id, c.body.available)
      return repDay(db, c.user.id)
    }],
    ['PUT', /^\/api\/my\/leads\/(\d+)\/priority$/, 'rep', (c, id) => {
      myLead(c, id)
      db.prepare('UPDATE leads SET priority = ?, updated_at = ? WHERE id = ?').run(oneOf(c.body.priority, ['High', 'Low'], 'priority'), Date.now(), id)
      return repDay(db, c.user.id)
    }],
    ['DELETE', /^\/api\/my\/leads\/(\d+)\/result$/, 'rep', (c, id) => { reopenVisit(db, c.user.id, id); return repDay(db, c.user.id) }],
    ['GET', /^\/api\/my\/day$/, 'rep', (c) => repDay(db, c.user.id)],
    ['GET', /^\/api\/my\/road$/, 'rep', (c) => roadFor(repDay(db, c.user.id))],
    ['POST', /^\/api\/my\/route$/, 'rep', (c) => {
      const r = confirmRoute(db, c.user.id, text(c.body.start, 'Starting point', 100), text(c.body.destination, 'Destination', 100), hours(c.body.hours))
      if (!r.assigned) scraper.forRoute(r.routeId)
      return repDay(db, c.user.id)
    }],
    ['POST', /^\/api\/my\/leads\/(\d+)\/remarks$/, 'rep', (c, id) => {
      myLead(c, id)
      addRemark(id, c.user.id, c.body.text)
      return repDay(db, c.user.id)
    }],
    ['POST', /^\/api\/my\/leads\/(\d+)\/result$/, 'rep', (c, id) => { finishVisit(db, c.user.id, id, oneOf(c.body.result, RESULTS, 'result')); return repDay(db, c.user.id) }],

    ['GET', /^\/api\/admin\/overview$/, 'admin', () => ({
      limit: MAX_LEADS,
      leads: db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(priority = 'High'), 0) high,
        COALESCE(SUM(EXISTS (SELECT 1 FROM assignments a WHERE a.lead_id = l.id AND a.status = 'active')), 0) assigned,
        COALESCE(SUM(EXISTS (SELECT 1 FROM assignments a WHERE a.lead_id = l.id AND a.status = 'done')), 0) done FROM leads l WHERE deleted_at IS NULL`).get(),
      reps: reps(),
      alerts: db.prepare('SELECT id, message, created_at FROM alerts WHERE dismissed_at IS NULL ORDER BY id DESC LIMIT 20').all(),
      schedule: db.prepare('SELECT enabled, time, every_days, next_run_at FROM scrape_schedule').get(),
      scraping: scraper.running(),
      runs: db.prepare('SELECT * FROM scrape_runs ORDER BY id DESC LIMIT 5').all(),
    })],
    ['GET', /^\/api\/admin\/leads$/, 'admin', (c) => {
      const q = c.query, where = ['l.deleted_at IS NULL'], args = []
      if (q.get('q')) { where.push("(l.name LIKE ? ESCAPE '\\' OR l.location LIKE ? ESCAPE '\\')"); const like = `%${q.get('q').slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`; args.push(like, like) }
      if (q.get('priority')) { where.push('l.priority = ?'); args.push(oneOf(q.get('priority'), ['High', 'Low'], 'priority')) }
      const st = q.get('status')
      if (st) where.push({ free: 'a.id IS NULL', active: "a.status = 'active'", done: "a.status = 'done'" }[oneOf(st, ['free', 'active', 'done'], 'status')])
      const from = `FROM leads l LEFT JOIN assignments a ON a.lead_id = l.id AND a.status IN ('active', 'done') LEFT JOIN users u ON u.id = a.rep_id WHERE ${where.join(' AND ')}`
      const page = Math.max(0, Math.min(1e5, Number.parseInt(q.get('page') || '0', 10) || 0)), size = 25
      return {
        size, total: db.prepare(`SELECT COUNT(*) n ${from}`).get(...args).n,
        leads: db.prepare(`SELECT l.id, l.name, l.location, l.score, l.priority, a.status, a.result, u.name rep,
          (SELECT COUNT(*) FROM lead_remarks r WHERE r.lead_id = l.id) remarks ${from} ORDER BY l.priority = 'High' DESC, l.score DESC, l.id LIMIT ? OFFSET ?`).all(...args, size, page * size),
      }
    }],
    ['GET', /^\/api\/admin\/leads\/(\d+)$/, 'admin', (c, id) => {
      const l = lead(id)
      return {
        ...l, why: JSON.parse(l.why),
        owner: db.prepare("SELECT a.rep_id, a.status, a.result, a.kind, u.name FROM assignments a JOIN users u ON u.id = a.rep_id WHERE a.lead_id = ? AND a.status IN ('active', 'done')").get(id) || null,
        remarks: db.prepare('SELECT r.id, r.body, r.created_at, r.updated_at, u.name author FROM lead_remarks r JOIN users u ON u.id = r.author_id WHERE r.lead_id = ? ORDER BY r.id DESC').all(id),
      }
    }],
    ['PATCH', /^\/api\/admin\/leads\/(\d+)$/, 'admin', (c, id) => {
      const old = lead(id), b = c.body, now = Date.now(), set = {}
      if ('priority' in b) set.priority = oneOf(b.priority, ['High', 'Low'], 'priority')
      const details = {}
      if ('name' in b && b.name !== old.name) details.name = text(b.name, 'Name', 200)
      if ('location' in b && b.location !== old.location) details.location = oneOf(b.location, locations(db).map((l) => l.name), 'location')
      if ('phone' in b && b.phone !== old.phone) details.phone = phone(b.phone)
      if ('email' in b && b.email !== old.email) details.email = email(b.email)
      if ('website' in b && b.website !== old.website) details.website = website(b.website)
      if (Object.keys(details).length) Object.assign(set, details, { edited: 1 })
      const keys = Object.keys(set) // fixed names from above, never user input
      if (!keys.length) return Object.keys(b).length ? undefined : bad('Nothing to change.')
      db.prepare(`UPDATE leads SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), now, id)
    }],
    ['DELETE', /^\/api\/admin\/leads\/(\d+)$/, 'admin', (c, id) => tx(db, () => { lead(id); releaseLead(db, id); db.prepare('UPDATE leads SET deleted_at = ? WHERE id = ?').run(Date.now(), id) })],
    ['PUT', /^\/api\/admin\/leads\/(\d+)\/assignment$/, 'admin', (c, id) => {
      const r = c.body.repId
      if (r !== null && !Number.isSafeInteger(r)) bad('Choose a sales representative.')
      manualAssign(db, id, r)
    }],
    ['POST', /^\/api\/admin\/leads\/(\d+)\/remarks$/, 'admin', (c, id) => { lead(id); addRemark(id, c.user.id, c.body.text) }],
    ['PATCH', /^\/api\/admin\/remarks\/(\d+)$/, 'admin', (c, id) => {
      if (!db.prepare('UPDATE lead_remarks SET body = ?, updated_at = ? WHERE id = ?').run(text(c.body.text, 'Remark', 1000), Date.now(), id).changes) throw new Problem(404, 'Remark not found.')
    }],
    ['GET', /^\/api\/admin\/reps\/(\d+)\/day$/, 'admin', (c, id) => { rep(id); return repDay(db, id) }],
    ['POST', /^\/api\/admin\/reps$/, 'admin', async (c) => { await createRep(c.body) }],
    ['PATCH', /^\/api\/admin\/reps\/(\d+)$/, 'admin', async (c, id) => {
      rep(id)
      const b = c.body
      const name = 'name' in b ? personName(b.name) : null, tel = 'phone' in b ? phone(b.phone) : null
      const hash = 'password' in b ? await hashPassword(password(b.password)) : null
      if ('active' in b && typeof b.active !== 'boolean') bad('Choose on or off.')
      tx(db, () => {
        if (name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id)
        if (tel !== null) db.prepare('UPDATE rep_profiles SET phone = ? WHERE user_id = ?').run(tel, id)
        if (hash) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id)
        if ('active' in b) db.prepare('UPDATE users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id)
        if (b.active === false) freeLeads(id)
        if (hash || b.active === false) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
      })
    }],
    // Only reps can be deleted, so the admin account can never be lost. Personal details are erased.
    ['DELETE', /^\/api\/admin\/reps\/(\d+)$/, 'admin', (c, id) => tx(db, () => {
      rep(id)
      freeLeads(id)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
      db.prepare("UPDATE rep_profiles SET phone = '', available = 0 WHERE user_id = ?").run(id)
      db.prepare("UPDATE users SET name = 'Deleted user', username = ?, password_hash = '', active = 0, deleted_at = ? WHERE id = ?").run(`deleted ${id}`, Date.now(), id)
    })],
    ['PUT', /^\/api\/admin\/schedule$/, 'admin', (c) => {
      const { enabled, time, everyDays } = c.body
      if (typeof enabled !== 'boolean') bad('Choose on or off.')
      if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) bad('Enter a time such as 02:00.')
      if (!Number.isInteger(everyDays) || everyDays < 1 || everyDays > 30) bad('Choose between 1 and 30 days.')
      db.prepare('UPDATE scrape_schedule SET enabled = ?, time = ?, every_days = ?, next_run_at = ?').run(enabled ? 1 : 0, time, everyDays, enabled ? nextRun(time, everyDays) : null)
    }],
    ['POST', /^\/api\/admin\/scrape$/, 'admin', () => { if (scraper.running()) throw new Problem(409, 'Scraping is already running.'); scraper.start('Started by admin') }],
    ['POST', /^\/api\/admin\/alerts\/(\d+)\/dismiss$/, 'admin', (c, id) => { db.prepare('UPDATE alerts SET dismissed_at = ? WHERE id = ?').run(Date.now(), id) }],
  ]

  const readBody = async (req) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Problem(415, 'Send JSON.')
    const parts = []
    let size = 0
    for await (const p of req) {
      if ((size += p.length) > 20_000) throw new Problem(413, 'That is too much text.')
      parts.push(p)
    }
    let b
    try { b = JSON.parse(Buffer.concat(parts).toString() || '{}') } catch { bad('Invalid JSON.') }
    return b && typeof b === 'object' && !Array.isArray(b) ? b : bad('Invalid JSON.')
  }
  const cookie = (token, age) => `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${process.env.HTTPS === '1' ? '; Secure' : ''}`

  async function handle(req, res) {
    if (!URL.canParse(req.url, 'http://x')) { res.writeHead(400); return res.end('Bad address') }
    const url = new URL(req.url, 'http://x'), p = url.pathname
    const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1]
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(body ?? { ok: true })) }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    const page = (f) => {
      if (!pages[f]) { res.writeHead(503); return res.end('The website is not built yet. Run: cd web && npm run build, then restart the server.') }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(pages[f])
    }
    try {
      if (!p.startsWith('/api/')) {
        if (req.method !== 'GET') throw new Problem(405, 'Not allowed.')
        if (p === '/') return page('dist-portal/portal.html')
        // The original planner contains every lead, so only admins may load it.
        if (p === '/planner') return auth.user(token)?.role === 'admin' ? page('dist/index.html') : (res.writeHead(302, { Location: '/' }), res.end())
        throw new Problem(404, 'Not found.')
      }
      if (req.method !== 'GET' && req.headers.origin && URL.parse(req.headers.origin)?.host !== req.headers.host) throw new Problem(403, 'Request blocked.')
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {}
      if (p === '/api/login' && req.method === 'POST') {
        const r = await auth.login(text(body.username, 'Username', 40), secret(body.password, 'Password'), req.socket.remoteAddress)
        if (r.error) throw new Problem(r.status, r.error)
        return send(200, { ok: true }, { 'Set-Cookie': cookie(r.token, r.maxAge) })
      }
      if (p === '/api/signup' && req.method === 'POST') {
        // Always creates a sales rep, whatever the request says.
        if (auth.tooMany(`signup|${req.socket.remoteAddress}`, 20)) throw new Problem(429, 'Too many sign-ups. Wait 10 minutes and try again.')
        const r = await auth.login(await createRep(body), body.password, req.socket.remoteAddress)
        if (r.error) throw new Problem(r.status, r.error)
        return send(200, { ok: true }, { 'Set-Cookie': cookie(r.token, r.maxAge) })
      }
      if (p === '/api/logout' && req.method === 'POST') { auth.logout(token); return send(200, null, { 'Set-Cookie': cookie('', 0) }) }
      const user = auth.user(token)
      if (!user) throw new Problem(401, 'Please log in.')
      if (p === '/api/me' && req.method === 'GET') return send(200, { name: user.name, role: user.role })
      for (const [method, re, role, fn] of routes) {
        const m = method === req.method && re.exec(p)
        if (!m) continue
        if (role !== 'any' && role !== user.role) throw new Problem(403, 'You do not have access to this.')
        return send(200, await fn({ user, token, body, query: url.searchParams }, ...m.slice(1).map(Number)))
      }
      throw new Problem(404, 'Not found.')
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e)
      if (!res.headersSent) send(e instanceof Problem ? e.status : 500, { error: e instanceof Problem ? e.message : 'Something went wrong. Please try again.' })
    }
  }
  return { server: http.createServer(handle), scraper }
}
