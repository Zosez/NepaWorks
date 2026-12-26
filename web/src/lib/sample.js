import { toMin } from './solver.js'
// Cleans and scores the organisers' CSV using the rules in the brief.
const TYPE = { wholesale: 'Wholesaler', distributor: 'Wholesaler', 'trade counter': 'Wholesaler', grocery: 'Retailer', convenience: 'Retailer', specialty: 'Retailer' }
export const band = (s) => (s >= 7 ? 'High' : s >= 4 ? 'Medium' : 'Low')
export const siteKey = (s) => s.replace(/\s+/g, '').toLowerCase()
export function scoreParts(categories, demand) {
  const cats = new Set(categories.map((c) => c.trim().toLowerCase()))
  const product = 3 * (cats.has('packaging') + cats.has('cleaning'))
  const dem = demand >= 30 ? 3 : demand >= 10 ? 1 : 0
  return { product, demand: dem, total: product + dem }
}
export function parseSample(csv) {
  const rows = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(','))
  const bySite = new Map(), removed = []
  for (const r of rows.sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const key = siteKey(r[1])
    if (bySite.has(key)) { removed.push({ id: r[0], keptId: bySite.get(key).id }); continue }
    const cats = r[4].split('|'), p = scoreParts(cats, +r[5])
    bySite.set(key, {
      id: r[0].trim(), name: r[2], type: TYPE[r[3].trim().toLowerCase()] || 'Unknown', categories: cats, demand: +r[5],
      x: +r[6], y: +r[7], opens: toMin(r[8]), closes: toMin(r[9]), parts: p, score: p.total, band: band(p.total),
      why: [`${p.product} pts: ${cats.join(', ')}`, `${p.demand} pts: ${r[5]} cases a week`],
    })
  }
  return { leads: [...bySite.values()], removed, total: rows.length }
}
