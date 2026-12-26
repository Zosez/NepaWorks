// Route selection and lead assignment. Every change runs inside one write transaction.
import { tx, MAX_LEADS } from './db.js'
import { schedule, dist, toMin, bestDuration } from '../web/src/lib/solver.js'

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

// Must run inside a transaction. Returns how many active leads the rep now has.
function fill(db, route) {
  const a = { x: route.sx, y: route.sy }, b = { x: route.dx, y: route.dy }
  const slots = freeSlots(db, route.rep_id)
  const near = db.prepare(`SELECT id, x, y, score, priority FROM leads l WHERE deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM assignments WHERE lead_id = l.id AND status IN ('active', 'done'))`).all()
    .map((l) => ({ ...l, off: kmFromRoute(l, a, b) }))
    .filter((l) => l.off <= MAX_OFF_ROUTE_KM)
    // Being on the way decides who qualifies. Among those, take high priority, then best score, then nearest.
    .sort((p, q) => (q.priority === 'High') - (p.priority === 'High') || q.score - p.score || p.off - q.off || p.id - q.id)
  near.slice(0, slots.length).forEach((l, i) => insert(db, l.id, route.rep_id, route.id, 'auto', slots[i]))
  const n = db.prepare("SELECT COUNT(*) n FROM assignments WHERE rep_id = ? AND status = 'active'").get(route.rep_id).n
  db.prepare('UPDATE routes SET status = ? WHERE id = ?').run(n ? 'ready' : 'searching', route.id)
  return n
}

export function confirmRoute(db, rep, start, destination) {
  return tx(db, () => {
    if (!isAvailable(db, rep)) throw new Problem(409, 'You are set to unavailable. Switch to available to get leads.')
    const s = place(db, start), d = place(db, destination)
    if (!s || !d) throw new Problem(400, 'Choose a starting point and destination from the lists.')
    const now = Date.now()
    db.prepare('UPDATE routes SET ended_at = ? WHERE rep_id = ? AND ended_at IS NULL').run(now, rep)
    // Unfinished automatic leads go back to the pool. Leads an admin chose stay with the rep.
    db.prepare("UPDATE assignments SET status = 'released', slot = NULL, ended_at = ? WHERE rep_id = ? AND status = 'active' AND kind = 'auto'").run(now, rep)
    const id = Number(db.prepare(`INSERT INTO routes (rep_id, start, destination, sx, sy, slat, slon, dx, dy, dlat, dlon, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'searching', ?)`).run(rep, start, destination, s.x, s.y, s.lat, s.lon, d.x, d.y, d.lat, d.lon, now).lastInsertRowid)
    db.prepare("UPDATE assignments SET route_id = ? WHERE rep_id = ? AND status = 'active'").run(id, rep)
    return { routeId: id, assigned: fill(db, db.prepare('SELECT * FROM routes WHERE id = ?').get(id)) }
  })
}

// Called after extra scraping. Alerts the admin if there is still nothing to give.
export function retryRoute(db, routeId) {
  return tx(db, () => {
    const r = db.prepare('SELECT r.*, u.name FROM routes r JOIN users u ON u.id = r.rep_id WHERE r.id = ? AND r.ended_at IS NULL').get(routeId)
    if (!r || r.status !== 'searching') return
    if (fill(db, r)) return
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
    const route = db.prepare('SELECT id FROM routes WHERE rep_id = ? AND ended_at IS NULL').get(repId)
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
  if (stops.length > 9) return [...stops].sort((a, b) => dist(start, a) - dist(start, b))
  const visit = bestDuration()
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
  go(start, 540, 0, stops, [])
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
  const stops = orderStops(rows.map((l) => ({ ...l, opens: toMin(l.opens), closes: toMin(l.closes) })), start, finish)
  const plan = schedule(stops, { start: 540, end: 1020, maxStops: 99, visit: bestDuration(), origin: start, finish })
  return {
    limit: MAX_LEADS, available, waiting: 0,
    route: { start: route.start, destination: route.destination, status: route.status, from: [route.slat, route.slon], to: [route.dlat, route.dlon], km: plan.km, returnAt: plan.returnAt, visit: bestDuration(), problems: plan.problems },
    leads: plan.rows.map(({ lead: l, arrive, begin, finish: end }) => ({
      id: l.id, name: l.name, location: l.location, lat: l.lat, lon: l.lon, phone: l.phone, email: l.email, website: l.website, rooms: l.rooms, score: l.score,
      why: JSON.parse(l.why), priority: l.priority, status: l.status, result: l.result, arrive, begin, end, remarks: remarks.all(l.id),
    })),
  }
}
