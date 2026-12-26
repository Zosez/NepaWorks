import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { openDb, importLeads, tx } from '../db.js'
import { createApp } from '../app.js'
import { hashPassword } from '../auth.js'
import { nextRun } from '../scrape.js'
import { ensureAdmin } from '../seed.js'
import { orderStops, kmFromRoute } from '../assign.js'

const PW = 'test-only-password'
const mk = (i, location, x, y, extra = {}) => ({ source: `t/${location}/${i}`, name: `${location} hotel ${i}`, location, x, y, lat: 27.7 + y / 110, lon: 85.3 + x / 98, opens: '09:00', closes: '17:00', phone: '', email: '', website: '', rooms: 10, demand: 5, score: 3 + (i % 7), why: [], ...extra })
const group = (name, n, x, y) => Array.from({ length: n }, (_, i) => mk(i, name, x + (i % 5) / 50, y + Math.floor(i / 5) / 50))
const LEADS = [...group('Alpha', 20, 0, 0), ...group('Beta', 3, 10, 10), ...group('Gamma', 1, 30, 30)]

let dir, db, base, app, extra = [], ids = {}, roadCalls = 0, roadsUp = true
const hash = await hashPassword(PW)
const addUser = (d, un, role) => tx(d, () => {
  const id = Number(d.prepare('INSERT INTO users (name, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, 1)').run(un, un, hash, role).lastInsertRowid)
  if (role === 'rep') d.prepare('INSERT INTO rep_profiles (user_id) VALUES (?)').run(id)
  else d.prepare('INSERT INTO admin_profiles (user_id) VALUES (?)').run(id)
  return id
})
const client = () => {
  let cookie = ''
  return async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) })
    const c = r.headers.get('set-cookie')
    if (c) cookie = c.split(';')[0]
    return { status: r.status, setCookie: c, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null }
  }
}
const login = async (un) => { const c = client(); assert.equal((await c('POST', '/api/login', { username: un, password: PW })).status, 200); return c }

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leads-'))
  db = openDb(path.join(dir, 'a.db'))
  importLeads(db, LEADS)
  for (const [u, r] of [['boss', 'admin'], ['r1', 'rep'], ['r2', 'rep'], ['r3', 'rep'], ['r4', 'rep'], ['r5', 'rep']]) ids[u] = addUser(db, u, r)
  app = createApp(db, { fetchLeads: async () => [...LEADS, ...extra], fetchRoad: async (pts) => { roadCalls++; if (!roadsUp) throw new Error('offline'); return { km: 5.5, line: pts } } })
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${app.server.address().port}`
})
after(() => { app.server.closeAllConnections(); app.server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }) })

test('login: wrong password fails, cookie is protected, guessing is limited', async () => {
  const c = client()
  assert.equal((await c('POST', '/api/login', { username: 'boss', password: 'nope' })).status, 401)
  const ok = await c('POST', '/api/login', { username: 'boss', password: PW })
  assert.match(ok.setCookie, /HttpOnly; SameSite=Strict/)
  for (let i = 0; i < 5; i++) await c('POST', '/api/login', { username: 'ghost', password: 'x' })
  assert.equal((await c('POST', '/api/login', { username: 'ghost', password: 'x' })).status, 429)
})

test('every admin address refuses visitors and representatives', async () => {
  const visitor = client(), rep = await login('r1')
  const calls = [['GET', '/overview'], ['GET', '/leads'], ['GET', '/leads/1'], ['PATCH', '/leads/1', { priority: 'High' }], ['DELETE', '/leads/1'], ['PUT', '/leads/1/assignment', { repId: ids.r1 }],
    ['POST', '/leads/1/remarks', { text: 'x' }], ['PATCH', '/remarks/1', { text: 'x' }], ['GET', `/reps/${ids.r2}/day`], ['POST', '/reps', {}], ['PATCH', `/reps/${ids.r2}`, {}], ['PUT', '/schedule', {}], ['POST', '/scrape', {}], ['POST', '/alerts/1/dismiss', {}]]
  for (const [m, u, b] of calls) {
    assert.equal((await visitor(m, '/api/admin' + u, b)).status, 401, `visitor ${m} ${u}`)
    assert.equal((await rep(m, '/api/admin' + u, b)).status, 403, `rep ${m} ${u}`)
  }
  assert.equal((await rep('GET', '/planner')).status, 302)
  assert.equal((await rep('POST', '/api/my/route', { start: 'Alpha', destination: 'Alpha' }, { Origin: 'http://evil.test' })).status, 403)
})

test('leads appear only after a route is confirmed, at most 8, and never shared', async () => {
  const a = await login('r1'), b = await login('r2'), c = await login('r3')
  assert.deepEqual((await a('GET', '/api/my/day')).body.leads, [])
  assert.deepEqual((await a('GET', '/api/locations')).body, [{ name: 'Alpha', free: 20 }, { name: 'Beta', free: 3 }, { name: 'Gamma', free: 1 }])
  assert.equal((await a('POST', '/api/my/route', { start: 'Alpha', destination: 'Nowhere' })).status, 400)
  const days = await Promise.all([a, b, c].map((x) => x('POST', '/api/my/route', { start: 'Alpha', destination: 'Alpha' })))
  const got = days.map((d) => d.body.leads.map((l) => l.id))
  assert.deepEqual(got.map((g) => g.length).sort(), [4, 8, 8]) // 20 leads: the last rep gets what is left
  assert.equal(new Set(got.flat()).size, 20)
  const other = got[1][0]
  assert.equal((await a('POST', `/api/my/leads/${other}/remarks`, { text: 'hi' })).status, 404)
  assert.equal((await a('POST', `/api/my/leads/${other}/result`, { result: 'Interested' })).status, 404)
})

test('remarks and priority: rep adds, admin edits, both persist; default is Low', async () => {
  const boss = await login('boss'), rep = await login('r1')
  const day = (await rep('GET', '/api/my/day')).body, id = day.leads[0].id
  assert.ok(day.leads.every((l) => l.priority === 'Low'))
  assert.equal((await rep('POST', `/api/my/leads/${id}/remarks`, { text: '   ' })).status, 400)
  await rep('POST', `/api/my/leads/${id}/remarks`, { text: '<b>Ask for Sita</b>' })
  const r = (await boss('GET', `/api/admin/leads/${id}`)).body.remarks[0]
  assert.equal(r.body, '<b>Ask for Sita</b>')
  assert.equal((await boss('PATCH', `/api/admin/remarks/${r.id}`, { text: 'Ask for the manager' })).status, 200)
  assert.equal((await boss('PATCH', `/api/admin/leads/${id}`, { priority: 'Urgent' })).status, 400)
  assert.equal((await boss('PATCH', `/api/admin/leads/${id}`, { website: 'javascript:alert(1)' })).status, 400)
  await boss('PATCH', `/api/admin/leads/${id}`, { priority: 'High', name: 'Renamed' })
  importLeads(db, LEADS) // a later scrape
  const l = (await rep('GET', '/api/my/day')).body.leads.find((x) => x.id === id)
  assert.deepEqual([l.name, l.priority, l.remarks[0].body], ['Renamed', 'High', 'Ask for the manager'])
})

test('manual assignment: limit of 8, moving a lead, waiting for a route', async () => {
  const boss = await login('boss'), rep4 = await login('r4')
  const free = (await boss('GET', '/api/admin/leads?status=free')).body.leads.map((l) => l.id)
  assert.equal((await boss('PUT', `/api/admin/leads/${free[0]}/assignment`, { repId: ids.r1 })).status, 409)
  assert.equal((await boss('PUT', `/api/admin/leads/${free[0]}/assignment`, { repId: ids.boss })).status, 400)
  assert.equal((await boss('PUT', `/api/admin/leads/${free[0]}/assignment`, { repId: ids.r4 })).status, 200)
  const d = (await rep4('GET', '/api/my/day')).body
  assert.deepEqual([d.waiting, d.leads.length], [1, 0])
  const taken = (await (await login('r1'))('GET', '/api/my/day')).body.leads[0].id
  await boss('PUT', `/api/admin/leads/${taken}/assignment`, { repId: ids.r4 })
  assert.equal(db.prepare("SELECT rep_id FROM assignments WHERE lead_id = ? AND status = 'active'").get(taken).rep_id, ids.r4)
})

test('no leads on the route: scrapes again, then alerts the admin, and recovers when leads appear', async () => {
  const boss = await login('boss'), rep = await login('r5')
  const g = (await boss('GET', '/api/admin/leads?q=Gamma')).body.leads[0].id
  await boss('PUT', `/api/admin/leads/${g}/assignment`, { repId: ids.r4 })
  const go = async () => {
    await rep('POST', '/api/my/route', { start: 'Gamma', destination: 'Gamma' })
    for (let i = 0; i < 50 && (await rep('GET', '/api/my/day')).body.route.status === 'searching'; i++) await new Promise((r) => setTimeout(r, 20))
    return (await rep('GET', '/api/my/day')).body
  }
  assert.equal((await go()).route.status, 'no_leads')
  const o = (await boss('GET', '/api/admin/overview')).body
  assert.match(o.alerts[0].message, /No free leads for r5/)
  assert.equal(o.runs[0].status, 'ok')
  extra = group('Gamma', 3, 30, 30)
  db.prepare('UPDATE scrape_runs SET finished_at = 1').run() // skip the 10-minute pause
  const d = await go()
  assert.deepEqual([d.route.status, d.leads.length], ['ready', 2])
})

test('finishing a visit frees a slot but keeps the lead with the rep', async () => {
  const rep = await login('r2'), id = (await rep('GET', '/api/my/day')).body.leads[0].id
  await rep('POST', `/api/my/leads/${id}/result`, { result: 'Interested' })
  const l = (await rep('GET', '/api/my/day')).body.leads.find((x) => x.id === id)
  assert.deepEqual([l.status, l.result], ['done', 'Interested'])
  assert.equal(db.prepare("SELECT COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'active'").get(ids.r2).n, 7)
})

test('deleted leads stay deleted after scraping; a disabled rep is logged out and loses leads', async () => {
  const boss = await login('boss'), rep = await login('r3'), id = (await rep('GET', '/api/my/day')).body.leads[0].id
  await boss('DELETE', `/api/admin/leads/${id}`)
  importLeads(db, LEADS)
  assert.equal((await boss('GET', `/api/admin/leads/${id}`)).status, 404)
  await boss('PATCH', `/api/admin/reps/${ids.r3}`, { active: false })
  assert.equal((await rep('GET', '/api/my/day')).status, 401)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'active'").get(ids.r3).n, 0)
})

test('signup: only ever creates a rep, logs in, and rejects bad input', async () => {
  const c = client(), form = { name: 'New Rep', username: 'newrep', password: PW, role: 'admin' }
  assert.equal((await c('POST', '/api/signup', { ...form, password: 'short' })).status, 400)
  assert.equal((await c('POST', '/api/signup', form)).status, 200)
  assert.equal((await c('GET', '/api/me')).body.role, 'rep')
  assert.equal((await c('GET', '/api/admin/overview')).status, 403)
  assert.equal((await client()('POST', '/api/signup', { ...form, username: 'NEWREP' })).status, 409)
})

test('profile: edit details and change password; other devices are logged out', async () => {
  const a = client(), b = client(), next = 'another-test-password'
  await a('POST', '/api/login', { username: 'newrep', password: PW }); await b('POST', '/api/login', { username: 'newrep', password: PW })
  assert.equal((await a('PATCH', '/api/profile', { name: 'Renamed Rep', phone: '98', role: 'admin' })).body.role, 'rep')
  assert.equal((await a('POST', '/api/profile/password', { current: 'wrong', next })).status, 400)
  assert.equal((await a('POST', '/api/profile/password', { current: PW, next })).status, 200)
  assert.deepEqual([(await a('GET', '/api/me')).status, (await b('GET', '/api/me')).status], [200, 401])
  assert.equal((await client()('POST', '/api/login', { username: 'newrep', password: PW })).status, 401)
  const boss = await login('boss')
  assert.equal((await boss('PATCH', '/api/profile', { name: 'Boss', phone: '1', job_title: 'Manager' })).body.job_title, 'Manager')
})

test('rep changes priority and undoes a result, on own leads only', async () => {
  const rep = await login('r2'), boss = await login('boss'), mine = (await rep('GET', '/api/my/day')).body.leads
  const other = db.prepare("SELECT lead_id id FROM assignments WHERE rep_id = ? AND status = 'active'").get(ids.r1).id
  const l = mine.find((x) => x.status === 'active'), done = mine.find((x) => x.status === 'done')
  await rep('PUT', `/api/my/leads/${l.id}/priority`, { priority: 'High' })
  assert.equal((await boss('GET', `/api/admin/leads/${l.id}`)).body.priority, 'High')
  assert.equal((await rep('PUT', `/api/my/leads/${l.id}/priority`, { priority: 'Medium' })).status, 400)
  assert.equal((await rep('PUT', `/api/my/leads/${other}/priority`, { priority: 'High' })).status, 404)
  assert.equal((await rep('DELETE', `/api/my/leads/${other}/result`)).status, 404)
  assert.equal((await rep('DELETE', `/api/my/leads/${done.id}/result`)).body.leads.find((x) => x.id === done.id).status, 'active')
})

test('unavailable rep keeps leads but gets no new ones', async () => {
  const rep = await login('r2'), boss = await login('boss')
  const before = (await rep('GET', '/api/my/day')).body.leads.length
  const off = (await rep('PUT', '/api/my/availability', { available: false })).body
  assert.deepEqual([off.available, off.leads.length], [false, before])
  assert.equal((await rep('POST', '/api/my/route', { start: 'Beta', destination: 'Beta' })).status, 409)
  const free = (await boss('GET', '/api/admin/leads?status=free')).body.leads[0].id
  assert.equal((await boss('PUT', `/api/admin/leads/${free}/assignment`, { repId: ids.r2 })).status, 409)
  assert.throws(() => db.prepare("INSERT INTO assignments (lead_id, rep_id, kind, status, slot, created_at) VALUES (?, ?, 'auto', 'active', 8, 1)").run(free, ids.r2), /not available/)
  assert.equal((await rep('PUT', '/api/my/availability', { available: true })).body.available, true)
  assert.equal((await rep('POST', '/api/my/route', { start: 'Beta', destination: 'Beta' })).status, 200)
})

test('starter admin: created once, and a changed password is never reset', async () => {
  const d = openDb(path.join(dir, 'c.db'))
  await ensureAdmin(d)
  assert.equal(d.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND username = 'admin' AND starter_password = 1").get().n, 1)
  d.prepare("UPDATE users SET password_hash = 'mine', starter_password = 0").run()
  await ensureAdmin(d)
  assert.deepEqual(d.prepare('SELECT password_hash h FROM users').all().map((r) => r.h), ['mine'])
  d.close()
})

test('malformed addresses and origins get an error and do not stop the server', async () => {
  const raw = (line, extra = '') => new Promise((ok) => {
    const s = net.connect(app.server.address().port, '127.0.0.1', () => s.write(`${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${extra}\r\n`))
    let d = ''
    s.on('data', (c) => { d += c }); s.on('close', () => ok(d.slice(9, 12))); s.setTimeout(1500, () => s.destroy())
  })
  assert.equal(await raw('GET //'), '400')
  assert.equal(await raw('POST /api/logout', 'Origin: null\r\nContent-Type: application/json\r\nContent-Length: 2\r\n'), '403')
  assert.equal((await client()('GET', '/api/me')).status, 401)
})

test('road line: saved after the first request, and the page still works when the road service is down', async () => {
  const rep = await login('r2')
  const a = (await rep('GET', '/api/my/road')).body
  await rep('GET', '/api/my/road')
  assert.deepEqual([a.km, roadCalls], [5.5, 1])
  roadsUp = false
  await rep('POST', '/api/my/route', { start: 'Alpha', destination: 'Alpha' })
  assert.deepEqual((await rep('GET', '/api/my/road')).body, { km: null, line: null })
})

test('schedule: a due run starts by itself, once, and sets the next time', async () => {
  const count = () => db.prepare("SELECT COUNT(*) n FROM scrape_runs WHERE reason = 'Schedule' AND status = 'ok'").get().n
  db.prepare("UPDATE scrape_schedule SET enabled = 0, time = '03:00', every_days = 1, next_run_at = 1").run()
  app.scraper.tick(); await new Promise((r) => setTimeout(r, 50))
  assert.equal(count(), 0) // off means off
  db.prepare('UPDATE scrape_schedule SET enabled = 1').run()
  app.scraper.tick(); app.scraper.tick(); await new Promise((r) => setTimeout(r, 50))
  assert.equal(count(), 1)
  assert.ok(db.prepare('SELECT next_run_at t FROM scrape_schedule').get().t > Date.now())
})

test('schedule: checks input and works out the next run', async () => {
  const boss = await login('boss')
  assert.equal((await boss('PUT', '/api/admin/schedule', { enabled: true, time: '25:00', everyDays: 1 })).status, 400)
  assert.equal((await boss('PUT', '/api/admin/schedule', { enabled: true, time: '03:30', everyDays: 7 })).status, 200)
  assert.ok((await boss('GET', '/api/admin/overview')).body.schedule.next_run_at > Date.now())
  const now = new Date(2026, 11, 26, 10, 0)
  assert.equal(nextRun('11:00', 1, now), new Date(2026, 11, 26, 11, 0).getTime())
  assert.equal(nextRun('09:00', 2, now), new Date(2026, 11, 28, 9, 0).getTime())
})

test('the database itself refuses a 9th lead and a second owner', () => {
  const d = openDb(path.join(dir, 'b.db'))
  importLeads(d, LEADS)
  const a = addUser(d, 'a', 'rep'), b = addUser(d, 'b', 'rep')
  const add = d.prepare("INSERT INTO assignments (lead_id, rep_id, kind, status, slot, created_at) VALUES (?, ?, 'auto', 'active', ?, 1)")
  for (let i = 1; i <= 8; i++) add.run(i, a, i)
  for (const slot of [1, 8, 9, 0, null]) assert.throws(() => add.run(9, a, slot))
  assert.throws(() => add.run(1, b, 1))
  assert.throws(() => add.run(9, 999, 1))
  d.close()
})

test('race: 6 separate processes confirm the same route at the same moment', async () => {
  const f = path.join(dir, 'race.db'), d = openDb(f)
  importLeads(d, group('Alpha', 30, 0, 0))
  const at = Date.now() + 1500
  const codes = await Promise.all(Array.from({ length: 6 }, (_, i) => addUser(d, `p${i}`, 'rep')).map((id) => new Promise((ok) => spawn(process.execPath, [path.join(import.meta.dirname, 'racer.js'), f, id, 'Alpha', 'Alpha', at]).on('exit', ok))))
  assert.deepEqual(codes, [0, 0, 0, 0, 0, 0])
  const n = d.prepare("SELECT COUNT(*) n, COUNT(DISTINCT lead_id) u FROM assignments WHERE status = 'active'").get()
  assert.deepEqual([n.n, n.u], [30, 30])
  assert.deepEqual(d.prepare('SELECT COUNT(*) n FROM assignments GROUP BY rep_id ORDER BY n DESC').all().map((r) => r.n), [8, 8, 8, 6])
  d.close()
})

test('stop order matches a full brute force; corridor distance is right', () => {
  const s = [[1, 3], [4, 1], [2, 2], [5, 5], [0, 4]].map(([x, y], id) => ({ id, x, y, opens: 540, closes: 1020 }))
  const end = { x: 6, y: 6 }, km = (r) => [...r, end].reduce((a, p) => ({ d: a.d + Math.abs(p.x - a.p.x) + Math.abs(p.y - a.p.y), p }), { d: 0, p: { x: 0, y: 0 } }).d
  const perms = (l) => (l.length ? l.flatMap((x) => perms(l.filter((y) => y !== x)).map((r) => [x, ...r])) : [[]])
  assert.equal(km(orderStops(s, { x: 0, y: 0 }, end)), Math.min(...perms(s).map(km)))
  assert.equal(kmFromRoute({ x: 5, y: 1 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 1)
  assert.equal(kmFromRoute({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5)
})
