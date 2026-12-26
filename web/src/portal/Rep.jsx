import { useEffect, useMemo, useState } from 'react'
import { StreetMap } from '../Map.jsx'
import { toClock, bestDuration, T_STAR } from '../lib/solver.js'
import { api, useAction, useLoad, Priority, PriorityPick, Remarks, Loading } from './ui.jsx'

const RESULTS = ['Interested', 'Follow up', 'Not interested']
const directions = (l) => `https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lon}`
const firstPhone = (l) => l.phone.split(/[;,]/)[0].trim()

export default function Rep() {
  const { data: day, error, load } = useLoad('/my/day', 4000)
  const places = useLoad('/locations', 30000)
  const [form, setForm] = useState(null), [open, setOpen] = useState(null)
  const a = useAction()
  // Polling returns new objects each time; keep the map still unless the stops really changed.
  const mapKey = JSON.stringify(day?.route && [day.route.from, day.route.to, day.leads.map((l) => [l.id, l.lat, l.lon, l.name, l.score])])
  const map = useMemo(() => { const m = JSON.parse(mapKey || 'null'); return m && { from: m[0], to: m[1], stops: m[2].map(([id, lat, lon, name, score]) => ({ id, lat, lon, name, score })) } }, [mapKey])
  const [road, setRoad] = useState(null) // { key, km, line }
  useEffect(() => {
    if (!map?.stops.length) return
    let on = true
    api('GET', '/my/road').then((r) => on && setRoad({ ...r, key: mapKey }), () => {})
    return () => { on = false }
  }, [map, mapKey])
  const byRoad = road && road.key === mapKey && road.line ? road : null
  if (!day || !places.data) return <Loading error={error || places.error} />

  const r = day.route, active = day.leads.filter((l) => l.status === 'active'), done = day.leads.length - active.length, next = active[0]
  const act = async (name, fn, msg) => { const ok = await a.run(name, fn, msg); await load(); return ok }
  const result = (l, x) => act('result', () => api('POST', `/my/leads/${l.id}/result`, { result: x }), `${l.name}: ${x}. You can undo this in the list.`)
  const priority = (l, p) => act('priority', () => api('PUT', `/my/leads/${l.id}/priority`, { priority: p }), `${l.name} is now ${p.toLowerCase()} priority.`)
  const toggle = () => act('avail', () => api('PUT', '/my/availability', { available: !day.available }), day.available ? 'You are unavailable. You keep your current leads but get no new ones.' : 'You are available again.')

  return (
    <>
      <div className="bar between"><span><span className={'state ' + (day.available ? 'on' : 'off')}>{day.available ? 'Available for leads' : 'Unavailable'}</span></span>
        <button disabled={!!a.busy} onClick={toggle}>{day.available ? 'Go unavailable' : 'Go available'}</button></div>
      {error && <div className="notice err" role="alert">{error}</div>}
      {a.note}
      {(!r || form) ? <Route day={day} places={places.data} first={form} active={active.length} busy={a.busy} cancel={r && (() => setForm(null))}
        confirm={async (f) => { if (await act('route', () => api('POST', '/my/route', f))) { setForm(null); setOpen(null); places.load() } }} /> : <>
        <section className="card">
          <div className="bar between" style={{ margin: 0 }}><p className="rec"><b>{r.start} to {r.destination}</b></p><button disabled={!day.available} onClick={() => setForm({ start: r.start, destination: r.destination, hours: r.hours })}>Change route</button></div>
          {r.status === 'searching' && <div className="notice" role="status" style={{ margin: '12px 0 0' }}>No free leads on this route yet. Searching for more hotels now. This can take a minute.</div>}
          {r.status === 'no_leads' && <div className="notice err" role="alert" style={{ margin: '12px 0 0' }}>No leads are available on this route, even after searching again. Your admin has been told. Try another route.</div>}
          {day.leads.length > 0 && <>
            <div className="progress" role="progressbar" aria-label="Visits done" aria-valuenow={done} aria-valuemin="0" aria-valuemax={day.leads.length}><div style={{ width: `${(done / day.leads.length) * 100}%` }} /></div>
            <p className="soft" style={{ margin: '8px 0 0' }}>{done} of {day.leads.length} visits done. {active.length} active {active.length === 1 ? 'lead' : 'leads'} (most allowed: {day.limit}). Working {r.hours} {r.hours === 1 ? 'hour' : 'hours'}, until {toClock(r.endsAt)}. Planned finish {toClock(r.returnAt)}, {byRoad ? `${byRoad.km.toFixed(1)} km by road` : `about ${r.km.toFixed(1)} km`}.</p></>}
          {r.problems.length > 0 && <p className="bad" style={{ margin: '8px 0 0' }}>This day is tight. You may not reach every hotel before it closes or be done by {toClock(r.endsAt)}.</p>}
        </section>
        {next && <section className="card next"><span className="soft">Next visit, planned for {toClock(next.begin)}</span>
          <h2>{next.name} <Priority value={next.priority} /></h2><p className="soft">{next.location}{next.phone && ` · ${firstPhone(next)}`}</p>
          <div className="bar"><a className="button" href={directions(next)} target="_blank" rel="noreferrer">Directions</a>{next.phone && <a className="button" href={`tel:${firstPhone(next).replace(/[^\d+]/g, '')}`}>Call</a>}<button className="big" onClick={() => setOpen(next.id)}>Details and remarks</button></div>
          <p style={{ margin: '0 0 6px' }}><b>How did it go?</b></p><div className="bar" style={{ margin: 0 }}>{RESULTS.map((x) => <button className="big" key={x} disabled={!!a.busy} onClick={() => result(next, x)}>{x}</button>)}</div></section>}
        {day.leads.length > 0 && !next && <section className="card next"><h2>All visits done</h2><p>Choose another route to get up to {day.limit} new leads.</p><button className="primary big" disabled={!day.available} onClick={() => setForm({ start: '', destination: '', hours: r.hours })}>Choose a new route</button></section>}
        {day.leads.length > 0 && <div className="two">
          <section className="card"><h2>Your leads, in visiting order</h2><ol className="stops">
            {day.leads.map((l, i) => <li key={l.id} className={l.status}>
              <span className="time">{toClock(l.begin)}</span><span className="pin">{l.status === 'done' ? '✓' : i + 1}</span>
              <span className="grow"><b>{l.name}</b> <Priority value={l.priority} /><br /><span className="small soft">{l.location}{l.result && <> · <b>{l.result}</b></>}{l.remarks.length > 0 && ` · ${l.remarks.length} ${l.remarks.length === 1 ? 'remark' : 'remarks'}`}</span></span>
              <button aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>{open === l.id ? 'Close' : 'Details'}</button>
              {open === l.id && <div className="detail">
                <div className="bar small"><b>Priority</b><PriorityPick value={l.priority} disabled={!!a.busy} onChange={(p) => priority(l, p)} /></div>
                <div className="bar small"><b>Result</b>{l.status === 'active' ? RESULTS.map((x) => <button key={x} disabled={!!a.busy} onClick={() => result(l, x)}>{x}</button>) : <><span>{l.result}</span><button disabled={!!a.busy} onClick={() => act('undo', () => api('DELETE', `/my/leads/${l.id}/result`), `${l.name} is active again.`)}>Undo</button></>}</div>
                <p className="small">{l.phone && <>Phone: {l.phone}<br /></>}{l.email && <>Email: {l.email}<br /></>}{l.website && <><a href={l.website} target="_blank" rel="noreferrer">Website</a> · </>}<a href={directions(l)} target="_blank" rel="noreferrer">Directions</a></p>
                <details className="small"><summary>Why this lead? Score {l.score} of 9</summary><ul>{l.why.map((w, k) => <li key={k} className="plain">{w.text}</li>)}</ul></details>
                <Remarks list={l.remarks} onAdd={async (text) => { await api('POST', `/my/leads/${l.id}/remarks`, { text }); await load() }} />
              </div>}
            </li>)}
          </ol></section>
          <section className="card sticky"><StreetMap depot={map.from} end={map.to} ours={map.stops} road={byRoad?.line} /><p className="small soft" style={{ margin: '8px 0 0' }}>S is your start and E is your destination. {byRoad ? 'The line follows real roads. Planned times are estimates.' : 'Lines show visit order, not roads.'}</p></section>
        </div>}
      </>}
    </>
  )
}

function Route({ day, places, first, active, busy, cancel, confirm }) {
  const [f, setF] = useState(first || { start: '', destination: '', hours: 8 })
  const visit = bestDuration(), hours = Number(f.hours), valid = hours >= 1 && hours <= 8 && Number.isInteger(hours * 2)
  const pick = (k, label) => <label>{label}<select required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="" disabled>Choose a location</option>{places.map((p) => <option key={p.name} value={p.name}>{p.name} ({p.free} free)</option>)}</select></label>
  return (
    <section className="card"><h2>{cancel ? 'Change your route' : 'Where are you working today?'}</h2>
      {!day.available ? <p>You are unavailable, so you cannot get leads. Choose <b>Go available</b> above to start.</p> : <>
        <p className="soft">Choose where you start, where you finish and how long you can work. The number shows how many hotels are free in each place.</p>
        {day.waiting > 0 && <p><b>Your admin has already picked {day.waiting} {day.waiting === 1 ? 'lead' : 'leads'} for you.</b> Confirm a route to see {day.waiting === 1 ? 'it' : 'them'}.</p>}
        {cancel && active > 0 && <p className="bad">You have {active} unfinished {active === 1 ? 'lead' : 'leads'}. Changing your route gives them back, except those your admin chose for you.</p>}
        <form className="route" onSubmit={(e) => { e.preventDefault(); confirm({ ...f, hours }) }}>{pick('start', 'Starting point')}{pick('destination', 'Destination')}
          <label>Hours you can work<input type="number" required min="1" max="8" step="0.5" inputMode="decimal" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></label>
          <button className="primary" disabled={!!busy || !f.start || !f.destination || !valid}>{busy === 'route' ? 'Finding leads…' : 'Confirm route'}</button>{cancel && <button type="button" onClick={cancel}>Cancel</button>}</form>
        <p style={{ margin: '12px 0 0' }}>{valid ? <>From 09:00 to {toClock(540 + hours * 60)}, you get <b>at most {Math.min(day.limit, Math.floor((hours * 60) / visit))} hotels</b>. Driving and waiting can lower that.</> : <span className="bad">Enter 1 to 8 hours, in half-hour steps.</span>}</p>
        <details className="small soft"><summary>How we work this out</summary><p style={{ margin: '6px 0 0' }}>The value of a visit is V(t) = 75t ÷ (t + 12) − t. Its derivative is zero at t = {T_STAR} minutes, and {visit} is the best length we may use. We add the best hotels on your way, {visit} minutes each plus driving and waiting, until your hours or the {day.limit}-lead limit run out.</p></details></>}
    </section>
  )
}
