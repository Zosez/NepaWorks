// Checks run both by `npm test` and by the "Tests" tab in the app.
import { V, dV, T_STAR, bestDuration, schedule, solve, exact, heuristic, eligible, better, toClock, pointsCeiling, solveFrom, onTimeChance, safePlan, whyNot, TRAFFIC } from './solver.js'
import { parseSample, scoreParts, siteKey } from './sample.js'

const BRIEF = { start: 540, end: 720, maxStops: 5, visit: 20, delay: 0 }
const pick = (leads, ids) => ids.map((i) => leads.find((l) => l.id === i))
const ids = (r) => r.map((s) => s.id).join(' > ')

// Deliberately simple: tries every order with no shortcuts.
function bruteForce(leads, opt) {
  let best = null
  const go = (route) => {
    if (route.length) {
      const s = schedule(route, opt)
      const c = { stops: route, points: s.points, km: s.km }
      if (s.feasible && better(c, best)) best = c
    }
    if (route.length < opt.maxStops) for (const l of eligible(leads)) if (!route.includes(l)) go([...route, l])
  }
  go([])
  return best
}

export function runChecks(csv, hotels, road) {
  const all = parseSample(csv)
  const ten = parseSample(csv.split(/\r?\n/).slice(0, 11).join('\n'))
  const out = []
  const check = (name, expected, actual) => out.push({ name, expected: String(expected), actual: String(actual), pass: String(expected) === String(actual) })

  check('Hand check: L01 score = 3 + 3 + 3', 9, all.leads.find((l) => l.id === 'L01').score)
  check('Demand limits 9 / 10 / 29 / 30 cases', '0,1,1,3', [9, 10, 29, 30].map((d) => scoreParts([], d).demand))
  check('Site names ignore case and spaces', siteKey('S01'), siteKey('  s 01 '))
  check('Repeated site: L10 removed, L01 kept', 'L10>L01', all.removed.map((r) => `${r.id}>${r.keptId}`))
  check("Calculus: V'(18) = 0", 0, dV(T_STAR))
  check('Calculus: 18 beats both endpoints', true, V(18) > V(10) && V(18) > V(30))
  check('Best allowed visit length (min)', 20, bestDuration())
  const cur = schedule(pick(all.leads, ['L01', 'L05', 'L03', 'L09']), BRIEF)
  check('Hand check: current route points, km, return', '34, 18, 11:50', `${cur.points}, ${cur.km}, ${toClock(cur.returnAt)}`)

  const b10 = bruteForce(ten.leads, BRIEF)
  check('10-row file: solver matches brute force', ids(b10.stops), ids(solve(ten.leads, BRIEF).stops))
  const best = solve(all.leads, BRIEF)
  check('210-row file: search finished (proven best)', 'exact', best.method)
  check('210-row file: same answer without the head start', ids(best.stops), ids(exact(all.leads, BRIEF).best.stops))

  const early = schedule([{ ...all.leads.find((l) => l.id === 'L09'), id: 'X' }], BRIEF)
  check('Early arrival at L09 (09:15): waits until 10:30', '09:15, 75, 10:30', `${toClock(early.rows[0].arrive)}, ${early.wait}, ${toClock(early.rows[0].begin)}`)
  const shut = all.leads.map((l) => (l.id === 'L05' ? { ...l, closes: 600 } : l))
  check('L05 closes at 10:00: old route is rejected', false, schedule(pick(shut, best.stops.map((s) => s.id)), BRIEF).feasible)
  const re = solve(shut, BRIEF)
  check('L05 closes at 10:00: new route is feasible without L05', 'true, false', `${schedule(re.stops, BRIEF).feasible}, ${re.stops.some((s) => s.id === 'L05')}`)

  const fixedSpread = { drive: [1, 1, 1], visit: [20, 20, 20] }
  check('On-time chance with no random delays', 1, onTimeChance(best.stops, BRIEF, fixedSpread))
  check('On-time chance if every drive takes 10% longer', 0, onTimeChance(best.stops, BRIEF, { ...fixedSpread, drive: [1.1, 1.1, 1.1] }))
  const jam = { ...BRIEF, minPerKm: TRAFFIC.jam }
  check('Traffic jam: L01 leg takes 3 km x 12 = 36 min', '09:36', toClock(schedule(pick(all.leads, ['L01']), jam).rows[0].arrive))
  check('Traffic jam: solver matches brute force (10 rows)', ids(bruteForce(ten.leads, jam)?.stops || []), ids(solve(ten.leads, jam).stops))
  const done = best.stops.slice(0, 2)
  const rest = solveFrom(all.leads.filter((l) => l.id !== 'L05'), BRIEF, done)
  check('Replanning mid-day keeps visits already made', 'L01 > L02, true', `${ids(rest.stops.slice(0, 2))}, ${schedule(rest.stops, BRIEF).feasible}`)
  const why = whyNot(all.leads.find((l) => l.id === 'L09'), best.stops, BRIEF)
  check('"Why not L09?": no swap beats the best route', true, why.kind !== 'swap' || why.points < 0 || (why.points === 0 && why.km >= 0))

  if (hotels) {
    const n = road.length
    let bad = 0
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (road[i][k] + road[k][j] < road[i][j]) bad++
    check('Road table: no detour is shorter than the direct entry', 0, bad)
    const onRoads = { ...BRIEF, road }
    const few = eligible(hotels).filter((_, i) => i % 11 === 0)
    check(`Real roads: solver matches brute force (${few.length} hotels)`, ids(bruteForce(few, onRoads).stops), ids(solve(few, onRoads).stops))
    check('Real roads, morning: search finished (proven best)', 'exact', solve(hotels, onRoads).method)
    const real = { ...BRIEF, end: 1020, maxStops: 12, road }
    const safe = safePlan(hotels, real)
    check('Real roads, full day: plan with room for delays works 80%+ of days', 'true, true', `${safe.chance >= 0.8}, ${schedule(safe.stops, real).feasible}`)
    const ex = solve(hotels, BRIEF)
    check('Hotels, morning: search finished (proven best)', 'exact', ex.method)
    const h = heuristic(hotels, BRIEF)
    const e = schedule(ex.stops, BRIEF)
    check('Hotels, morning: shortcut method matches the proof (points, km)', `${e.points}, ${e.km}`, `${h.points}, ${h.km}`)
    const day = { ...BRIEF, end: 1020, maxStops: 12 }
    const d = schedule(solve(hotels, day).stops, day)
    check('Hotels, full day: reaches the highest possible points', pointsCeiling(hotels, day), d.points)
    check('Hotels, full day: feasible with no repeats', 'true, 12', `${d.feasible}, ${new Set(d.rows.map((r) => r.lead.id)).size}`)
  }
  return out
}
