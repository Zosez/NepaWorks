// Route model. No React in here, so the tests and the page run the same code.
export const DEPOT = { x: 0, y: 0 }
export const MIN_PER_KM = 5
export const DURATIONS = [10, 15, 20, 25, 30]

// ---------- calculus ----------
export const V = (t) => (75 * t) / (t + 12) - t
export const dV = (t) => 900 / (t + 12) ** 2 - 1 // quotient rule: 75*12/(t+12)^2 - 1
export const T_STAR = Math.sqrt(900) - 12 // V'(t)=0 -> (t+12)^2=900 -> t=18
export const bestDuration = () => DURATIONS.reduce((a, b) => (V(b) > V(a) ? b : a))

// ---------- time and distance ----------
export const toMin = (s) => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
export const toClock = (t) => {
  const r = Math.round(t)
  return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`
}
const r3 = (n) => Math.round(n * 1000) / 1000
export const dist = (a, b) => r3(Math.abs(a.x - b.x) + Math.abs(a.y - b.y))

// ---------- schedule one route ----------
export function schedule(stops, opt) {
  let pos = DEPOT, t = opt.start, km = 0, wait = 0, points = 0
  const problems = []
  const rows = stops.map((s) => {
    const leg = dist(pos, s)
    km += leg
    const arrive = t + leg * MIN_PER_KM + (opt.delay || 0)
    const begin = Math.max(arrive, s.opens)
    const finish = begin + opt.visit
    if (finish > s.closes) problems.push(`${s.id} finishes ${toClock(finish)}, after closing at ${toClock(s.closes)}`)
    wait += begin - arrive
    points += s.score
    t = finish
    pos = s
    return { lead: s, leg, arrive, begin, finish, wait: begin - arrive }
  })
  const back = stops.length ? dist(pos, DEPOT) : 0
  km = r3(km + back)
  t += back * MIN_PER_KM
  if (t > opt.end) problems.push(`Returns ${toClock(t)}, after ${toClock(opt.end)}`)
  if (stops.length > opt.maxStops) problems.push(`More than ${opt.maxStops} stops`)
  return { rows, back, km, drive: km * MIN_PER_KM, wait, points, visits: stops.length, returnAt: t, slack: opt.end - t, feasible: !problems.length, problems }
}

export const eligible = (leads) => leads.filter((l) => l.score >= 4)
const seq = (r) => r.map((s) => s.id).join('>')

// More points, then shorter, then alphabetically earlier ID sequence.
export function better(a, b) {
  if (!b) return true
  if (a.points !== b.points) return a.points > b.points
  if (Math.abs(a.km - b.km) > 1e-6) return a.km < b.km
  return seq(a.stops) < seq(b.stops)
}
const result = (stops, opt) => {
  const s = schedule(stops, opt)
  return s.feasible ? { stops, points: s.points, km: s.km } : null
}

// ---------- baseline: always drive to the nearest lead that still fits ----------
export function nearestFirst(leads, opt) {
  const route = []
  const pool = eligible(leads)
  while (route.length < opt.maxStops) {
    const pos = route.at(-1) || DEPOT
    const next = pool
      .filter((l) => !route.includes(l) && result([...route, l], opt))
      .sort((a, b) => dist(pos, a) - dist(pos, b) || (a.id < b.id ? -1 : 1))[0]
    if (!next) break
    route.push(next)
  }
  return route
}

// ---------- heuristic: remove a few stops, reinsert the best ones, repeat ----------
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
// Returns extra km if the route stays feasible, otherwise -1. Kept allocation-free for speed.
function tryInsert(route, at, lead, opt) {
  let pos = DEPOT, t = opt.start, km = 0
  for (let i = 0; i <= route.length; i++) {
    const s = i < at ? route[i] : i === at ? lead : route[i - 1]
    const d = Math.abs(pos.x - s.x) + Math.abs(pos.y - s.y)
    km += d
    t = Math.max(t + d * MIN_PER_KM + (opt.delay || 0), s.opens) + opt.visit
    if (t > s.closes + 1e-9) return -1
    pos = s
  }
  const d = Math.abs(pos.x) + Math.abs(pos.y)
  return t + d * MIN_PER_KM > opt.end + 1e-9 ? -1 : km + d
}
function fill(route, pool, opt, rand, noise, kmCost = 1) {
  while (route.length < opt.maxStops) {
    let best = null
    for (const l of pool) {
      if (route.includes(l)) continue
      for (let i = 0; i <= route.length; i++) {
        const km = tryInsert(route, i, l, opt)
        if (km < 0) continue
        const rank = l.score * 2 - km * kmCost + (noise ? rand() * noise : 0)
        if (!best || rank > best.rank) best = { rank, l, i }
      }
    }
    if (!best) break
    route.splice(best.i, 0, best.l)
  }
  return route
}
export function heuristic(leads, opt, iterations = 1500) {
  const pool = eligible(leads)
  const rand = rng(7)
  let best = null, cur = null
  for (let k = 0; k < iterations; k++) {
    // restart now and then so one bad neighbourhood cannot trap the search
    let r = k % 100 === 0 || !cur ? [] : [...cur.stops]
    const drop = r.length ? 1 + Math.floor(rand() * Math.min(4, r.length)) : 0
    const from = Math.floor(rand() * Math.max(1, r.length))
    for (let d = 0; d < drop; d++) r.splice(rand() < 0.5 ? from % r.length : Math.floor(rand() * r.length), 1)
    // vary how much distance matters, so far-away clusters of strong leads get tried too
    r = fill(r, pool, opt, rand, k === 0 ? 0 : 4, [1, 0.4, 0.1][k % 3])
    const c = r.length ? result(r, opt) : null
    if (!c) continue
    if (k % 100 === 0 || !cur || better(c, cur)) cur = c
    if (better(c, best)) best = c
  }
  return best
}

// ---------- exact: branch and bound ----------
export function exact(leads, opt, seed = null, nodeLimit = 4e6) {
  const pool = eligible(leads).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  let best = seed, nodes = 0, complete = true
  const used = new Set(), route = []
  const topScore = pool[0]?.score || 0
  const go = (pos, t, km, pts) => {
    if (++nodes > nodeLimit) { complete = false; return }
    if (route.length) {
      const c = { stops: route, points: pts, km: r3(km + dist(pos, DEPOT)) }
      if (better(c, best)) best = { ...c, stops: [...route] }
    }
    const left = opt.maxStops - route.length
    if (!left) return
    for (const l of pool) {
      if (!complete) return
      if (used.has(l)) continue
      const bound = pts + l.score + (left - 1) * topScore
      if (best && bound < best.points) break // pool is sorted, so the rest are no better
      const leg = dist(pos, l)
      if (best && bound === best.points && km + leg + dist(l, DEPOT) > best.km + 1e-6) continue
      const fin = Math.max(t + leg * MIN_PER_KM + (opt.delay || 0), l.opens) + opt.visit
      if (fin > l.closes || fin + dist(l, DEPOT) * MIN_PER_KM > opt.end) continue
      used.add(l); route.push(l)
      go(l, fin, km + leg, pts + l.score)
      route.pop(); used.delete(l)
    }
  }
  go(DEPOT, opt.start, 0, 0)
  return { best, nodes, complete }
}

// No route can beat the N highest scores added together.
export const pointsCeiling = (leads, opt) => eligible(leads).map((l) => l.score).sort((a, b) => b - a).slice(0, opt.maxStops).reduce((a, b) => a + b, 0)

export function solve(leads, opt) {
  const h = heuristic(leads, opt)
  if (!h) return { stops: [], method: 'exact', nodes: 0 }
  // Longer days have too many orders to check, so only try the full proof for short routes.
  if (opt.maxStops <= 6) {
    const e = exact(leads, opt, h)
    return { stops: e.best.stops, method: e.complete ? 'exact' : 'heuristic', nodes: e.nodes }
  }
  return { stops: h.stops, method: 'heuristic', nodes: 0 }
}
