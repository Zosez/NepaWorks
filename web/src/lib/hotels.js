import { toMin } from './solver.js'
// r is the hotel's row in the road-distance table.
export const loadHotels = (d, roads) => {
  const row = new Map(roads.ids.map((id, i) => [id, i]))
  return d.leads.map((l) => ({ ...l, type: 'Hotel', opens: toMin(l.opens), closes: toMin(l.closes), r: row.get(l.id) }))
}
