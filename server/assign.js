// Route selection and lead assignment. Every change runs inside one write transaction.
import { tx, MAX_LEADS } from './db.js'
import { schedule, dist, toMin, bestDuration } from '../web/src/lib/solver.js'

const DAY_START = 540 // 09:00
export const MAX_OFF_ROUTE_KM = 1 // a lead counts as "on the way" within this distance of the straight line
export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status }
}

// Locations come from the leads themselves. A location's position is the middle of its leads.
export const locations = (db) => db.prepare(`SELECT location name, SUM(NOT EXISTS (SELECT 1 FROM assignments WHERE lead_id = l.id AND status IN ('active', 'done'))) free
  FROM leads l WHERE deleted_at IS NULL GROUP BY location ORDER BY location COLLATE NOCASE`).all()
const place = (db, name) => {
  const p = db.prepare('SELECT AVG(x) x, AVG(y) y, AVG(lat) lat, AVG(lon) lon, COUNT(*) n FROM leads WHERE location = ? AND deleted_at IS NULL').get(name)
  return p.n ? p : null
}

export function kmFromRoute(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy
  const t = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

const isAvailable = (db, rep) => !!db.prepare('SELECT available FROM rep_profiles WHERE user_id = ?').get(rep).available

// Going unavailable keeps current leads but stops new ones, including a search in progress.
export function setAvailable(db, rep, on) {
  tx(db, () => {
    db.prepare('UPDATE rep_profiles SET available = ? WHERE user_id = ?').run(on ? 1 : 0, rep)
    if (!on) db.prepare("UPDATE routes SET ended_at = ? WHERE rep_id = ? AND ended_at IS NULL AND status IN ('searching', 'no_leads')").run(Date.now(), rep)
  })
}

const freeSlots = (db, rep) => {
  const used = new Set(db.prepare("SELECT slot FROM assignments WHERE rep_id = ? AND status = 'active'").all(rep).map((r) => r.slot))
  return Array.from({ length: MAX_LEADS }, (_, i) => i + 1).filter((s) => !used.has(s))
}
const insert = (db, lead, rep, route, kind, slot) => db.prepare(`INSERT INTO assignments (lead_id, rep_id, route_id, kind, status, slot, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?)`).run(lead, rep, route, kind, slot, Date.now())

export const hoursText = (h) => `${h} ${h === 1 ? 'hour' : 'hours'}`
const asStop = (l) => ({ ...l, opens: toMin(l.opens), closes: toMin(l.closes) })
const dayOptions = (route) => ({ start: DAY_START, end: DAY_START + route.hours * 60, maxStops: 99, visit: bestDuration(), origin: { x: route.sx, y: route.sy }, finish: { x: route.dx, y: route.dy } })

// Best place to add a lead so the whole day still fits the rep's hours and every opening time, or null.
function fitInto(stops, lead, opt) {
  let best = null
  for (let i = 0; i <= stops.length; i++) {
    const s = schedule([...stops.slice(0, i), lead, ...stops.slice(i)], opt)
    if (s.feasible && (!best || s.returnAt < best.returnAt)) best = s
  }
  return best && best.rows.map((r) => r.lead)
}

// Must run inside a transaction. The visit length comes from the calculus result, so the rep's
// hours decide how many leads fit once driving and waiting are counted (never more than 8).
function fill(db, route) {
  const a = { x: route.sx, y: route.sy }, b = { x: route.dx, y: route.dy }
  const slots = freeSlots(db, route.rep_id)
  const near = db.prepare(`SELECT id, x, y, opens, closes, score, priority FROM leads l WHERE deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM assignments WHERE lead_id = l.id AND status IN ('active', 'done'))`).all()
    .map((l) => ({ ...l, off: kmFromRoute(l, a, b) }))
    .filter((l) => l.off <= MAX_OFF_ROUTE_KM)
    // Being on the way decides who qualifies. Among those, take high priority, then best score, then nearest.
    .sort((p, q) => (q.priority === 'High') - (p.priority === 'High') || q.score - p.score || p.off - q.off || p.id - q.id)
  const opt = dayOptions(route)
  const held = db.prepare("SELECT l.id, l.x, l.y, l.opens, l.closes FROM assignments a JOIN leads l ON l.id = a.lead_id WHERE a.rep_id = ? AND a.status = 'active'").all(route.rep_id).map(asStop)
  let stops = orderStops(held, opt.origin, opt.finish)
  if (held.length && !schedule(stops, opt).feasible) throw new Problem(409, `Your admin picked ${held.length} ${held.length === 1 ? 'lead that does' : 'leads that do'} not fit into ${hoursText(route.hours)} on this route. Add time, choose another route, or ask your admin.`)
  for (const l of near) {
    if (!slots.length) break
    const next = fitInto(stops, asStop(l), opt)
    if (!next) continue
    stops = orderStops(next, opt.origin, opt.finish) // re-sort, so time saved can fit another hotel
    insert(db, l.id, route.rep_id, route.id, 'auto', slots.shift())
  }
  const n = db.prepare("SELECT COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'active'").get(route.rep_id).n
  db.prepare('UPDATE routes SET status = ? WHERE id = ?').run(n ? 'ready' : 'searching', route.id)
  return { n, near: near.length }
}

export function confirmRoute(db, rep, start, destination, hours = 8) {
  return tx(db, () => {
    if (!isAvailable(db, rep)) throw new Problem(409, 'You are set to unavailable. Switch to available to get leads.')
    const s = place(db, start), d = place(db, destination)
    if (!s || !d) throw new Problem(400, 'Choose a starting point and destination from the lists.')
    const now = Date.now()
    db.prepare('UPDATE routes SET ended_at = ? WHERE rep_id = ? AND ended_at IS NULL').run(now, rep)
    // Unfinished automatic leads go back to the pool. Leads an admin chose stay with the rep.
    db.prepare("UPDATE assignments SET status = 'released', slot = NULL, ended_at = ? WHERE rep_id = ? AND status = 'active' AND kind = 'auto'").run(now, rep)
    const id = Number(db.prepare(`INSERT INTO routes (rep_id, start, destination, sx, sy, slat, slon, dx, dy, dlat, dlon, hours, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'searching', ?)`).run(rep, start, destination, s.x, s.y, s.lat, s.lon, d.x, d.y, d.lat, d.lon, hours, now).lastInsertRowid)
    db.prepare("UPDATE assignments SET route_id = ? WHERE rep_id = ? AND status = 'active'").run(id, rep)
    const { n, near } = fill(db, db.prepare('SELECT * FROM routes WHERE id = ?').get(id))
    // Undoes everything above, so the rep keeps the route they had.
    if (!n && near) throw new Problem(409, `No hotel fits into ${hoursText(hours)} on this route. Add time or choose places closer together.`)
    return { routeId: id, assigned: n }
  })
}

// Called after extra scraping. Alerts the admin if there is still nothing to give.
export function retryRoute(db, routeId) {
  return tx(db, () => {
    const r = db.prepare('SELECT r.*, u.name FROM routes r JOIN users u ON u.id = r.rep_id WHERE r.id = ? AND r.ended_at IS NULL').get(routeId)
    if (!r || r.status !== 'searching') return
    if (fill(db, r).n) return
    db.prepare("UPDATE routes SET status = 'no_leads' WHERE id = ?").run(routeId)
    db.prepare('INSERT INTO alerts (message, created_at) VALUES (?, ?)').run(`No free leads for ${r.name} on the route ${r.start} to ${r.destination}, even after scraping again.`, Date.now())
  })
}

export function manualAssign(db, leadId, repId) {
  return tx(db, () => {
    if (!db.prepare('SELECT 1 FROM leads WHERE id = ? AND deleted_at IS NULL').get(leadId)) throw new Problem(404, 'Lead not found.')
    if (repId !== null && !db.prepare('SELECT 1 FROM rep_profiles p JOIN users u ON u.id = p.user_id WHERE u.id = ? AND u.active = 1').get(repId)) throw new Problem(400, 'Choose an active sales representative.')
    const now = db.prepare("SELECT rep_id, status FROM assignments WHERE lead_id = ? AND status IN ('active', 'done')").get(leadId)
    if (now && now.status === 'active' && now.rep_id === repId) return
    releaseLead(db, leadId)
    if (repId === null) return
    if (!isAvailable(db, repId)) throw new Problem(409, 'This representative is not available right now.')
    const [slot] = freeSlots(db, repId)
    if (!slot) throw new Problem(409, `This representative already has ${MAX_LEADS} active leads.`)
    const route = db.prepare('SELECT * FROM routes WHERE rep_id = ? AND ended_at IS NULL').get(repId)
    if (route) { // the whole day, visits already made included, must still fit the rep's hours
      const opt = dayOptions(route)
      const day = db.prepare("SELECT l.* FROM leads l WHERE l.id = ? OR l.id IN (SELECT lead_id FROM assignments WHERE route_id = ? AND rep_id = ? AND status IN ('active', 'done'))").all(leadId, route.id, repId).map(asStop)
      if (!schedule(orderStops(day, opt.origin, opt.finish), opt).feasible) throw new Problem(409, `This lead does not fit into the representative's ${hoursText(route.hours)} on the route ${route.start} to ${route.destination}.`)
    }
    insert(db, leadId, repId, route?.id ?? null, 'manual', slot)
    if (route) db.prepare("UPDATE routes SET status = 'ready' WHERE id = ?").run(route.id)
  })
}
// Must run inside a transaction.
export const releaseLead = (db, leadId) => db.prepare("UPDATE assignments SET status = 'released', slot = NULL, result = NULL, ended_at = ? WHERE lead_id = ? AND status IN ('active', 'done')").run(Date.now(), leadId)

export function finishVisit(db, repId, leadId, result) {
  const r = db.prepare("UPDATE assignments SET status = 'done', slot = NULL, result = ?, ended_at = ? WHERE lead_id = ? AND rep_id = ? AND status = 'active' AND route_id IS NOT NULL").run(result, Date.now(), leadId, repId)
  if (!r.changes) throw new Problem(404, 'Lead not found.')
}

// Undo a result tapped by mistake. Needs a free slot, because the lead becomes active again.
export function reopenVisit(db, repId, leadId) {
  tx(db, () => {
    const a = db.prepare("SELECT a.id FROM assignments a JOIN routes r ON r.id = a.route_id AND r.ended_at IS NULL WHERE a.lead_id = ? AND a.rep_id = ? AND a.status = 'done'").get(leadId, repId)
    if (!a) throw new Problem(404, 'Lead not found.')
    const [slot] = freeSlots(db, repId)
    if (!slot) throw new Problem(409, `You already have ${MAX_LEADS} active leads.`)
    db.prepare("UPDATE assignments SET status = 'active', result = NULL, ended_at = NULL, slot = ? WHERE id = ?").run(slot, a.id)
  })
}

// Best visiting order from start to destination: fewest late visits, then earliest finish.
export function orderStops(stops, start, finish) {
  const visit = bestDuration()
  if (stops.length > 9) { // too many orders to try them all: add each stop where it costs the least time
    const opt = { start: DAY_START, end: 1440, maxStops: 99, visit, origin: start, finish }
    return stops.reduce((route, x) => {
      const ways = Array.from({ length: route.length + 1 }, (_, i) => schedule([...route.slice(0, i), x, ...route.slice(i)], opt))
      return ways.sort((a, b) => a.problems.length - b.problems.length || a.returnAt - b.returnAt)[0].rows.map((r) => r.lead)
    }, [])
  }
  let best = null
  const go = (pos, t, late, left, route) => {
    if (best && (late > best.late || (late === best.late && t >= best.t))) return
    if (!left.length) {
      const end = t + dist(pos, finish) * 5
      if (!best || late < best.late || end < best.t) best = { late, t: end, route }
      return
    }
    for (const s of left) {
      const f = Math.max(t + dist(pos, s) * 5, s.opens) + visit
      go(s, f, late + (f > s.closes), left.filter((o) => o !== s), [...route, s])
    }
  }
  go(start, DAY_START, 0, stops, [])
  return best.route
}

export function repDay(db, repId) {
  const route = db.prepare('SELECT * FROM routes WHERE rep_id = ? AND ended_at IS NULL').get(repId)
  const available = isAvailable(db, repId)
  const waiting = db.prepare("SELECT COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'active' AND route_id IS NULL").get(repId).n
  if (!route) return { limit: MAX_LEADS, available, route: null, waiting, leads: [] }
  const rows = db.prepare(`SELECT l.*, a.status, a.result, a.kind FROM assignments a JOIN leads l ON l.id = a.lead_id
    WHERE a.rep_id = ? AND a.route_id = ? AND a.status IN ('active', 'done') AND l.deleted_at IS NULL`).all(repId, route.id)
  const remarks = db.prepare(`SELECT r.id, r.body, r.created_at, r.updated_at, u.name author FROM lead_remarks r JOIN users u ON u.id = r.author_id WHERE r.lead_id = ? ORDER BY r.id DESC`)
  const start = { x: route.sx, y: route.sy }, finish = { x: route.dx, y: route.dy }
  const stops = orderStops(rows.map(asStop), start, finish)
  const plan = schedule(stops, dayOptions(route))
  return {
    limit: MAX_LEADS, available, waiting: 0,
    route: { start: route.start, destination: route.destination, status: route.status, hours: route.hours, endsAt: DAY_START + route.hours * 60, from: [route.slat, route.slon], to: [route.dlat, route.dlon], km: plan.km, returnAt: plan.returnAt, visit: bestDuration(), problems: plan.problems },
    leads: plan.rows.map(({ lead: l, arrive, begin, finish: end }) => ({
      id: l.id, name: l.name, location: l.location, lat: l.lat, lon: l.lon, phone: l.phone, email: l.email, website: l.website, rooms: l.rooms, score: l.score,
      why: JSON.parse(l.why), priority: l.priority, status: l.status, result: l.result, arrive, begin, end, remarks: remarks.all(l.id),
    })),
  }
}
