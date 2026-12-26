// Route model. No React in here, so the tests and the page run the same code.
export const DEPOT = { x: 0, y: 0, r: 0 }
export const TRAFFIC = { normal: 5, busy: 7.5, jam: 12 } // minutes per km: 12, 8 and 5 km/h
const pace = (opt) => opt.minPerKm || 5 // 5 is the rule in the brief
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
// Real road km when a road table is given, otherwise the brief's grid distance.
export const dist = (a, b, opt) => (opt?.road ? opt.road[a.r][b.r] / 100 : r3(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)))
// Where the plan starts: the depot, or the last hotel already visited today.
const origin = (opt) => opt.origin || DEPOT
// Where the plan ends: the depot unless a destination is given.
const finishAt = (opt) => opt.finish || DEPOT

// ---------- schedule one route ----------
export function schedule(stops, opt) {
  let pos = origin(opt), t = opt.start, km = 0, wait = 0, points = 0
  const problems = []
  const rows = stops.map((s) => {
    const leg = dist(pos, s, opt)
    km += leg
    const arrive = t + leg * pace(opt) + (opt.delay || 0)
    const begin = Math.max(arrive, s.opens)
    const finish = begin + opt.visit
    if (finish > s.closes) problems.push(`${s.id} finishes ${toClock(finish)}, after closing at ${toClock(s.closes)}`)
    wait += begin - arrive
    points += s.score
    t = finish
    pos = s
    return { lead: s, leg, arrive, begin, finish, wait: begin - arrive }
  })
  const back = stops.length ? dist(pos, finishAt(opt), opt) : 0
  km = r3(km + back)
  t += back * pace(opt)
  if (t > opt.end) problems.push(`Returns ${toClock(t)}, after ${toClock(opt.end)}`)
  if (stops.length > opt.maxStops) problems.push(`More than ${opt.maxStops} stops`)
  return { rows, back, km, drive: km * pace(opt), wait, points, visits: stops.length, returnAt: t, slack: opt.end - t, feasible: !problems.length, problems }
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
      .sort((a, b) => dist(pos, a, opt) - dist(pos, b, opt) || (a.id < b.id ? -1 : 1))[0]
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
// Works on plain number tables because this runs millions of times.
function tables(pool, opt) {
  const n = pool.length, all = [...pool, origin(opt), finishAt(opt)], w = n + 2, km = new Float64Array(w * w)
  for (let a = 0; a < w; a++) for (let b = 0; b < w; b++) km[a * w + b] = a === b ? 0 : dist(all[a], all[b], opt)
  return { n, w, km, opens: pool.map((l) => l.opens), closes: pool.map((l) => l.closes), score: pool.map((l) => l.score) }
}
// Route length in km with lead `x` inserted at position `at`, or -1 if that breaks a time limit.
function tryInsert(T, route, at, x, opt, perKm, delay) {
  let pos = T.n, t = opt.start, km = 0
  for (let i = 0; i <= route.length; i++) {
    const s = i < at ? route[i] : i === at ? x : route[i - 1]
    const d = T.km[pos * T.w + s]
    km += d
    t += d * perKm + delay
    if (t < T.opens[s]) t = T.opens[s]
    t += opt.visit
    if (t > T.closes[s] + 1e-9) return -1
    pos = s
  }
  const d = T.km[pos * T.w + T.n + 1]
  return t + d * perKm > opt.end + 1e-9 ? -1 : km + d
}
function fill(T, route, opt, rand, noise, kmCost) {
  const perKm = pace(opt), delay = opt.delay || 0
  while (route.length < opt.maxStops) {
    let bestRank = -Infinity, bx = -1, bi = 0
    for (let x = 0; x < T.n; x++) {
      if (route.includes(x)) continue
      for (let i = 0; i <= route.length; i++) {
        const km = tryInsert(T, route, i, x, opt, perKm, delay)
        if (km < 0) continue
        const rank = T.score[x] * 2 - km * kmCost + (noise ? rand() * noise : 0)
        if (rank > bestRank) { bestRank = rank; bx = x; bi = i }
      }
    }
    if (bx < 0) break
    route.splice(bi, 0, bx)
  }
  return route
}
export function heuristic(leads, opt, iterations = 1500) {
  const pool = eligible(leads), T = tables(pool, opt), rand = rng(7)
  let best = null, cur = null, curIdx = []
  for (let k = 0; k < iterations; k++) {
    // restart now and then so one bad neighbourhood cannot trap the search
    const fresh = k % 100 === 0 || !cur
    const r = fresh ? [] : [...curIdx]
    const drop = r.length ? 1 + Math.floor(rand() * Math.min(4, r.length)) : 0
    const from = Math.floor(rand() * Math.max(1, r.length))
    for (let d = 0; d < drop; d++) r.splice(rand() < 0.5 ? from % r.length : Math.floor(rand() * r.length), 1)
    // vary how much distance matters, so far-away clusters of strong leads get tried too
    fill(T, r, opt, rand, k === 0 ? 0 : 4, [1, 0.4, 0.1][k % 3])
    const c = r.length ? result(r.map((x) => pool[x]), opt) : null
    if (!c) continue
    if (fresh || better(c, cur)) { cur = c; curIdx = r }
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
      const c = { stops: route, points: pts, km: r3(km + dist(pos, finishAt(opt), opt)) }
      if (better(c, best)) best = { ...c, stops: [...route] }
    }
    const left = opt.maxStops - route.length
    if (!left) return
    for (const l of pool) {
      if (!complete) return
      if (used.has(l)) continue
      const bound = pts + l.score + (left - 1) * topScore
      if (best && bound < best.points) break // pool is sorted, so the rest are no better
      const leg = dist(pos, l, opt)
      if (best && bound === best.points && km + leg + dist(l, finishAt(opt), opt) > best.km + 1e-6) continue
      const fin = Math.max(t + leg * pace(opt) + (opt.delay || 0), l.opens) + opt.visit
      if (fin > l.closes || fin + dist(l, finishAt(opt), opt) * pace(opt) > opt.end) continue
      used.add(l); route.push(l)
      go(l, fin, km + leg, pts + l.score)
      route.pop(); used.delete(l)
    }
  }
  go(origin(opt), opt.start, 0, 0)
  return { best, nodes, complete }
}

// No route can beat the N highest scores added together.
export const pointsCeiling = (leads, opt) => eligible(leads).map((l) => l.score).sort((a, b) => b - a).slice(0, opt.maxStops).reduce((a, b) => a + b, 0)

export function solve(leads, opt) {
  const h = heuristic(leads, opt, opt.iterations)
  if (!h) return { stops: [], method: 'exact', nodes: 0 }
  // Longer days have too many orders to check, so only try the full proof for short routes.
  if (opt.maxStops <= 6) {
    const e = exact(leads, opt, h)
    return { stops: e.best.stops, method: e.complete ? 'exact' : 'heuristic', nodes: e.nodes }
  }
  return { stops: h.stops, method: 'heuristic', nodes: 0 }
}

// Replan the rest of the day, keeping the visits already made.
export function solveFrom(leads, opt, done) {
  if (!done.length) return solve(leads, opt)
  const rest = { ...opt, origin: done.at(-1), start: schedule(done, opt).rows.at(-1).finish, maxStops: opt.maxStops - done.length }
  if (rest.maxStops <= 0) return { stops: done, method: 'exact', nodes: 0 }
  const r = solve(leads.filter((l) => !done.includes(l)), rest)
  return { ...r, stops: [...done, ...r.stops] }
}

// ---------- chance of getting back on time ----------
// ASSUMPTIONS: a drive takes 80% to 200% of the planned time, a visit 15 to 30 minutes.
// The planned value is the most likely one (triangular distribution).
export const SPREAD = { drive: [0.8, 1, 2], visit: [15, 20, 30] }
const triangle = (u, [a, c, b]) => (b === a ? a : u < (c - a) / (b - a) ? a + Math.sqrt(u * (b - a) * (c - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - c)))
export function onTimeChance(stops, opt, spread = SPREAD, days = 1000) {
  const rand = rng(11)
  let good = 0
  for (let d = 0; d < days; d++) {
    let pos = origin(opt), t = opt.start, ok = true
    for (const s of [...stops, finishAt(opt)]) {
      t += dist(pos, s, opt) * pace(opt) * triangle(rand(), spread.drive)
      if (s !== finishAt(opt)) {
        t = Math.max(t, s.opens) + triangle(rand(), spread.visit)
        if (t > s.closes + 1e-9) ok = false
      }
      pos = s
    }
    if (ok && t <= opt.end + 1e-9) good++
  }
  return good / days
}

// The part of the day still ahead, after the visits already made.
export const restOfDay = (stops, opt, done) => (done ? [stops.slice(done), { ...opt, origin: stops[done - 1], start: schedule(stops.slice(0, done), opt).rows.at(-1).finish }] : [stops, opt])

// Best route that is also likely to work: keep more and more time in hand
// until the chance of staying on time reaches the target.
export function safePlan(leads, opt, done = [], target = 0.8) {
  let best = null
  for (const margin of [0, 15, 30, 45, 60, 90, 120]) {
    // Visits already made keep their real closing times.
    const tight = leads.map((l) => (done.includes(l) ? l : { ...l, closes: l.closes - margin }))
    const r = solveFrom([...tight.filter((l) => !done.includes(l)), ...done], { iterations: 500, ...opt, end: opt.end - margin }, done)
    const stops = r.stops.map((s) => leads.find((l) => l.id === s.id))
    if (stops.length <= done.length) break
    const chance = onTimeChance(...restOfDay(stops, opt, done.length))
    if (!best || chance > best.chance) best = { ...r, stops, margin, chance }
    if (chance >= target) break
  }
  return best || { stops: done, method: 'exact', margin: 0, chance: 0 }
}

// ---------- why is this lead not on the route? ----------
export function whyNot(lead, stops, opt, fixed = 0) {
  if (lead.score < 4) return { kind: 'low' }
  const at = (list, i) => [...list.slice(0, i), lead, ...list.slice(i)]
  if (stops.length < opt.maxStops) {
    let best = null
    for (let i = fixed; i <= stops.length; i++) {
      const s = schedule(at(stops, i), opt)
      if (!best || (s.feasible && !best.feasible) || (s.feasible === best.feasible && s.km < best.km)) best = s
    }
    if (!best.feasible) return { kind: 'time', problem: best.problems[0] }
  }
  const now = schedule(stops, opt)
  let swap = null
  for (let out = fixed; out < stops.length; out++) {
    const left = stops.filter((_, i) => i !== out)
    for (let i = fixed; i <= left.length; i++) {
      const c = result(at(left, i), opt)
      if (c && better(c, swap)) swap = { ...c, out: stops[out] }
    }
  }
  return swap ? { kind: 'swap', out: swap.out, points: swap.points - now.points, km: r3(swap.km - now.km) } : { kind: 'time', problem: 'no swap fits the opening hours and return time' }
}
