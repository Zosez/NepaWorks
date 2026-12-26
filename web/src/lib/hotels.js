import { toMin } from './solver.js'
export const loadHotels = (d) => d.leads.map((l) => ({ ...l, type: 'Hotel', opens: toMin(l.opens), closes: toMin(l.closes) }))
