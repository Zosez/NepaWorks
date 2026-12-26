// Prints the numbers used in docs/ROUTE_COMPARISON.html
import fs from 'node:fs'
import { loadHotels } from '../src/lib/hotels.js'
import { solve, safePlan, schedule, onTimeChance, TRAFFIC, nearestFirst, toClock } from '../src/lib/solver.js'
const read = (f) => JSON.parse(fs.readFileSync(new URL('../src/data/' + f, import.meta.url), 'utf8'))
const roads = read('roads.json'), road = roads.tenMetres, hotels = loadHotels(read('hotels.json'), roads)
for (const [n, o] of [['full day', { start: 540, end: 1020, maxStops: 12, visit: 20 }], ['morning', { start: 540, end: 720, maxStops: 5, visit: 20 }]])
  for (const t of ['normal', 'busy', 'jam']) {
    const opt = { ...o, road, minPerKm: TRAFFIC[t] }, t0 = Date.now(), safe = safePlan(hotels, opt), ms = Date.now() - t0
    for (const [k, st] of [['with room for delays', safe.stops], ['most points', solve(hotels, opt).stops], ['nearest first', nearestFirst(hotels, opt)]]) {
      const s = schedule(st, opt)
      console.log([n, t, k, s.points + ' pts', s.visits + ' visits', s.km.toFixed(1) + ' km', 'back ' + toClock(s.returnAt), 'works ' + Math.round(onTimeChance(st, opt) * 100) + '%', k[0] === 'w' ? 'margin ' + safe.margin + ' min, ' + ms + ' ms' : ''].join(' | '))
    }
  }
