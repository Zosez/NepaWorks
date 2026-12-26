// Real road line and distance for a rep's day, from the public OSRM server.
// Only map coordinates are sent. If the server is down, the page keeps its straight lines.
const NONE = { km: null, line: null }

async function osrm(points) {
  const path = points.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(';')
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${path}?overview=full&geometries=geojson`, { headers: { 'User-Agent': 'hackathon-lead-demo/1.0' }, signal: AbortSignal.timeout(6000) })
  const j = await r.json()
  if (j.code !== 'Ok') throw new Error(j.code)
  return { km: j.routes[0].distance / 1000, line: j.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]) }
}

export function createRoads(fetchRoad = osrm) {
  const saved = new Map()
  return async (day) => {
    if (!day.route || !day.leads.length) return NONE
    const points = [day.route.from, ...day.leads.map((l) => [l.lat, l.lon]), day.route.to]
    const key = JSON.stringify(points)
    if (saved.size > 200) saved.clear()
    // Saving the promise means two requests at once still ask the road server only once.
    if (!saved.has(key)) saved.set(key, fetchRoad(points).catch((e) => { console.error('Road lookup failed:', e.message); setTimeout(() => saved.delete(key), 60e3).unref(); return NONE }))
    return saved.get(key)
  }
}
