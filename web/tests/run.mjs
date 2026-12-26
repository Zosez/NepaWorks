import fs from 'node:fs'
import { runChecks } from '../src/lib/checks.js'
import { loadHotels } from '../src/lib/hotels.js'
const read = (f) => fs.readFileSync(new URL('../src/data/' + f, import.meta.url), 'utf8')
const roads = JSON.parse(read('roads.json'))
const road = roads.tenMetres
const hotels = loadHotels(JSON.parse(read('hotels.json')), roads)
const res = runChecks(read('sample.csv'), hotels, road)
for (const r of res) console.log(r.pass ? 'PASS' : 'FAIL', '|', r.name, '| expected', r.expected, '| got', r.actual)
console.log(`${res.filter((r) => r.pass).length} of ${res.length} passed`)
if (res.some((r) => !r.pass)) process.exit(1)
