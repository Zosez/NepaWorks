import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { DEPOT } from './lib/solver.js'

const OURS = '#257de0', BASE = '#c65a11'

const NONE = []

// Without `end`, the route returns to the depot.
export function StreetMap({ depot, end, leads = NONE, ours, base = NONE, road }) {
  const el = useRef(null)
  useEffect(() => {
    const m = L.map(el.current, { scrollWheelZoom: false })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m)
    const ll = (s) => [s.lat, s.lon]
    const text = (s) => { const d = document.createElement('span'); d.textContent = s; return d }
    for (const l of leads) if (l.score >= 4) L.circleMarker(ll(l), { radius: 4, weight: 1, color: '#fff', fillColor: '#5a6675', fillOpacity: 0.75 }).bindTooltip(text(`${l.name}: ${l.score} points`)).addTo(m)
    const line = (r) => [depot, ...r.map(ll), end || depot]
    if (base.length) L.polyline(line(base), { color: BASE, weight: 2.5, dashArray: '6 6' }).addTo(m)
    if (ours.length) L.polyline(road || line(ours), { color: OURS, weight: 3.5 }).addTo(m)
    const pin = (t, c = '') => L.divIcon({ className: 'pin ' + c, html: t, iconSize: [26, 26] })
    L.marker(depot, { icon: pin(end ? 'S' : 'D', 'depot') }).bindTooltip(end ? 'Start' : 'Depot').addTo(m)
    if (end) L.marker(end, { icon: pin('E', 'depot') }).bindTooltip('Destination').addTo(m)
    ours.forEach((s, i) => L.marker(ll(s), { icon: pin(String(i + 1)) }).bindTooltip(text(`${i + 1}. ${s.name}: ${s.score} points`)).addTo(m))
    m.fitBounds(L.latLngBounds(line([...ours, ...base])).pad(0.08))
    return () => m.remove()
  }, [depot, end, leads, ours, base, road])
  return <div className="map" ref={el} role="img" aria-label="Street map of the route" />
}

// Works offline. Legs turn one corner, the way distance is measured.
export function GridMap({ leads, ours, base }) {
  const pts = [DEPOT, ...ours, ...base]
  const span = (k) => [Math.min(...pts.map((p) => p[k])) - 0.6, Math.max(...pts.map((p) => p[k])) + 0.6]
  const [x0, x1] = span('x'), [y0, y1] = span('y')
  const W = 640, H = 430, k = Math.min(W / (x1 - x0), H / (y1 - y0))
  const X = (x) => W / 2 + (x - (x0 + x1) / 2) * k, Y = (y) => H / 2 - (y - (y0 + y1) / 2) * k
  const path = (r) => [...r, DEPOT].reduce((d, s) => `${d} H${X(s.x)} V${Y(s.y)}`, `M${X(0)} ${Y(0)}`)
  return (
    <div className="map"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Grid map of both routes">
      {leads.filter((l) => l.score >= 4).map((l) => <circle key={l.id} cx={X(l.x)} cy={Y(l.y)} r="4" fill="#9aa6b2"><title>{`${l.name}: ${l.score} points`}</title></circle>)}
      {base.length > 0 && <path d={path(base)} fill="none" stroke={BASE} strokeWidth="2" strokeDasharray="6 5" transform="translate(3 3)" />}
      {ours.length > 0 && <path d={path(ours)} fill="none" stroke={OURS} strokeWidth="3" />}
      <rect x={X(0) - 12} y={Y(0) - 12} width="24" height="24" rx="5" fill="#17202b" stroke="#fff" strokeWidth="2" /><text x={X(0)} y={Y(0) + 5} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700">D</text>
      {ours.map((s, i) => <g key={s.id}><title>{`${s.name}: ${s.score} points`}</title><circle cx={X(s.x)} cy={Y(s.y)} r="12" fill={OURS} stroke="#fff" strokeWidth="2" /><text x={X(s.x)} y={Y(s.y) + 4.5} textAnchor="middle" fill="#fff" fontSize="12" fontWeight="700">{i + 1}</text></g>)}
    </svg></div>
  )
}
