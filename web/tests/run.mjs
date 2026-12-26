import fs from 'node:fs'
import { runChecks } from '../src/lib/checks.js'
import { loadHotels } from '../src/lib/hotels.js'
import { solve, schedule, nearestFirst, toClock } from '../src/lib/solver.js'
const read = (f) => fs.readFileSync(new URL('../src/data/' + f, import.meta.url), 'utf8')
const hotels = loadHotels(JSON.parse(read('hotels.json')))
const res = runChecks(read('sample.csv'), hotels)
for (const r of res) console.log(r.pass ? 'PASS' : 'FAIL', '|', r.name, '| expected', r.expected, '| got', r.actual)
console.log(`${res.filter((r) => r.pass).length} of ${res.length} passed`)
for (const [n, o] of [['morning', { start: 540, end: 720, maxStops: 5, visit: 20 }], ['full day', { start: 540, end: 1020, maxStops: 12, visit: 20 }]]) {
  const t = Date.now(), r = solve(hotels, o), ms = Date.now() - t
  for (const [k, st] of [['ours', r.stops], ['nearest', nearestFirst(hotels, o)]]) {
    const s = schedule(st, o)
    console.log(n, k, r.method, ms + 'ms', s.points, 'pts', s.km, 'km', toClock(s.returnAt), st.map((x) => x.name + ':' + x.score).join(' > '))
  }
}
if (res.some((r) => !r.pass)) process.exit(1)
