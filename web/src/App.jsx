import { useMemo, useState } from 'react'
import csv from './data/sample.csv?raw'
import hotelData from './data/hotels.json'
import { parseSample } from './lib/sample.js'
import { loadHotels } from './lib/hotels.js'
import { solve, schedule, nearestFirst, bestDuration, pointsCeiling, toClock, toMin } from './lib/solver.js'
import { runChecks } from './lib/checks.js'
import { StreetMap, GridMap } from './Map.jsx'
import Calculus from './Calculus.jsx'

const HOTELS = loadHotels(hotelData)
const SAMPLE = parseSample(csv)
const DAYS = { full: { label: 'Full day', start: 540, end: 1020, maxStops: 12 }, morning: { label: 'Morning', start: 540, end: 720, maxStops: 5 } }
const VISIT = bestDuration()
const TABS = { plan: 'Day plan', leads: 'Leads', calc: 'Visit length', tests: 'Tests' }
const Seg = ({ items, value, set, label }) => <div className="seg" role="group" aria-label={label}>{Object.entries(items).map(([k, v]) => <button key={k} aria-pressed={k === value} onClick={() => set(k)}>{v}</button>)}</div>
const km = (n) => n.toFixed(1)

export default function App() {
  const [source, setSource] = useState('hotels')
  const [day, setDay] = useState('full')
  const [tab, setTab] = useState('plan')
  const [delay, setDelay] = useState(0)
  const [changes, setChanges] = useState({}) // id -> { closed } or { closes }
  const [street, setStreet] = useState(location.protocol !== 'file:' && navigator.onLine)
  const isHotels = source === 'hotels'
  const all = isHotels ? HOTELS : SAMPLE.leads

  const leads = useMemo(() => all.filter((l) => !changes[l.id]?.closed).map((l) => (changes[l.id]?.closes ? { ...l, closes: changes[l.id].closes } : l)), [all, changes])
  const opt = useMemo(() => ({ ...DAYS[day], visit: VISIT, delay }), [day, delay])
  const plan = useMemo(() => solve(leads, opt), [leads, opt])
  const original = useMemo(() => solve(all, { ...opt, delay: 0 }), [all, opt])
  const base = useMemo(() => (isHotels ? nearestFirst(leads, opt) : ['L01', 'L05', 'L03', 'L09'].map((i) => SAMPLE.leads.find((l) => l.id === i)).map((l) => (changes[l.id]?.closes ? { ...l, closes: changes[l.id].closes } : l))), [isHotels, leads, opt, changes])
  const A = schedule(plan.stops, opt), B = schedule(base, opt)
  const baseClosed = base.filter((l) => changes[l.id]?.closed)
  const baseOk = B.feasible && !baseClosed.length
  const changed = delay > 0 || Object.keys(changes).length > 0
  const oldStops = original.stops.map((s) => leads.find((l) => l.id === s.id)).filter(Boolean)
  const oldPlan = schedule(oldStops, opt)
  const lost = original.stops.filter((s) => changes[s.id]?.closed)
  const baseName = isHotels ? 'Nearest-first route' : 'Current route'
  const reset = () => { setChanges({}); setDelay(0) }
  const change = (id, v) => setChanges((c) => ({ ...c, [id]: v }))
  const ceiling = pointsCeiling(leads, opt)
  const proof = plan.method === 'exact' ? 'Proven best: the search covered every route that could win.'
    : A.points === ceiling ? `No ${opt.maxStops}-stop route can score more than ${ceiling} points. The distance comes from a shortcut search, so a slightly shorter order may exist.`
      : 'Found with a shortcut search, so a slightly better route may exist.'

  return (
    <main>
      <header>
        <div><h1>{isHotels ? 'Kathmandu hotel sales route' : 'NEPA sample lead route'}</h1><span className="soft">One rep, one day: who to visit, in what order, for how long</span></div>
        <div className="noprint"><Seg label="Lead source" items={{ hotels: 'Scraped hotels', sample: 'NEPA sample CSV' }} value={source} set={(v) => { setSource(v); setDay(v === 'hotels' ? 'full' : 'morning'); reset() }} /></div>
      </header>
      <div className="bar noprint"><Seg label="View" items={TABS} value={tab} set={setTab} /></div>

      {tab === 'plan' && <>
        <div className="bar noprint">
          <Seg label="Working day" items={{ full: 'Full day, back by 17:00', morning: 'Morning, back by 12:00' }} value={day} set={(v) => { setDay(v); reset() }} />
          <label>Traffic delay per drive <input type="range" min="0" max="15" step="5" value={delay} onChange={(e) => setDelay(+e.target.value)} /> {delay} min</label>
          <button onClick={() => window.print()}>Print rep sheet</button>
          {changed && <button onClick={reset}>Undo all changes</button>}
        </div>
        <section className="card">
          {plan.stops.length ? <p className="rec"><b>Use the planned route: {A.points} priority points from {A.visits} visits, back at {toClock(A.returnAt)}.</b>{' '}
            {baseOk ? <>The {baseName.toLowerCase()} earns {B.points} points over {km(B.km)} km; ours drives {km(A.km)} km.</> : <>The {baseName.toLowerCase()} no longer works: {baseClosed.length ? `${baseClosed[0].name} is closed` : B.problems[0]}.</>}</p>
            : <p className="rec">No route fits these limits. Reduce the delay or undo a change.</p>}
          <p className="small soft" style={{ margin: '8px 0 0' }}>{proof}</p>
        </section>
        {changed && <div className="notice" role="status"><b>Replanned.</b> Before: {schedule(original.stops, { ...opt, delay: 0 }).points} points. Now: {A.points} points. {lost.length ? `The old plan loses ${lost.map((s) => s.name).join(', ')}.` : oldPlan.feasible ? 'The old plan would still work.' : `The old plan would fail: ${oldPlan.problems[0]}.`}</div>}
        <div className="two">
          <section className="card">
            <h2>Routes</h2>
            <p className="small"><span className="key" style={{ background: 'var(--ours)' }} />Our route <span className="key" style={{ background: 'var(--base)', marginLeft: 14 }} />{baseName} (dashed)
              {isHotels && <label className="noprint" style={{ marginLeft: 14 }}><input type="checkbox" checked={street} onChange={(e) => setStreet(e.target.checked)} /> Street map (needs internet)</label>}</p>
            {isHotels && street ? <StreetMap depot={hotelData.depot} leads={leads} ours={plan.stops} base={base} /> : <GridMap leads={leads} ours={plan.stops} base={base} />}
            <p className="small soft" style={{ marginTop: 8 }}>Lines show visit order, not roads. Distance is east-west plus north-south km, at 5 minutes per km.</p>
          </section>
          <section className="card">
            <h2>Comparison</h2>
            <div className="scroll"><table><thead><tr><th></th><th className="n">Our route</th><th className="n">{baseName}</th></tr></thead><tbody>
              {[['Priority points', (r) => r.points], ['Visits', (r) => r.visits], ['Points per visit', (r) => (r.visits ? (r.points / r.visits).toFixed(1) : '-')], ['Distance (km)', (r) => km(r.km)], ['Driving (min)', (r) => Math.round(r.drive + (r.visits ? delay * r.visits : 0))], ['Waiting (min)', (r) => Math.round(r.wait)], ['Back at depot', (r) => toClock(r.returnAt)], ['Spare time (min)', (r) => Math.round(r.slack)]]
                .map(([n, f]) => <tr key={n}><td>{n}</td><td className="n"><b>{f(A)}</b></td><td className="n">{f(B)}</td></tr>)}
              <tr><td>Feasible</td><td className="n good">{A.feasible ? 'Yes' : 'No'}</td><td className={'n ' + (baseOk ? 'good' : 'bad')}>{baseOk ? 'Yes' : 'No'}</td></tr>
            </tbody></table></div>
            <p className="small soft" style={{ marginTop: 10 }}>{isHotels ? 'Scraped hotels have no existing route, so we compare with a rep who always drives to the nearest suitable hotel.' : 'The current route is the one given in the brief: L01, L05, L03, L09.'} Both follow the same rules.</p>
          </section>
        </div>
        {[['Our schedule', A, true], [baseName + ' schedule', B, false]].map(([title, r, edit]) => <section className="card" key={title}>
          <h2>{title}</h2>
          {edit && <p className="small soft noprint">Try it: cancel a visit or change a closing time, and the day replans.</p>}
          <div className="scroll"><table><thead><tr><th>#</th><th>Business</th><th className="n">Points</th><th className="n">Drive km</th><th className="n">Arrive</th><th className="n">Start</th><th className="n">Finish</th><th className="n">Wait</th><th>Closes</th>{edit && <th className="noprint">Change</th>}</tr></thead><tbody>
            {r.rows.map((s, i) => <tr key={s.lead.id}><td>{i + 1}</td><td><b>{s.lead.name}</b><br /><span className="small soft">{s.lead.id}{s.lead.phone && ` · ${s.lead.phone}`}</span></td><td className="n">{s.lead.score}</td><td className="n">{km(s.leg)}</td><td className="n">{toClock(s.arrive)}</td><td className="n">{toClock(s.begin)}</td><td className="n">{toClock(s.finish)}</td><td className="n">{Math.round(s.wait)}</td>
              <td>{edit ? <input type="time" aria-label={`Closing time for ${s.lead.name}`} value={toClock(s.lead.closes)} onChange={(e) => e.target.value && change(s.lead.id, { closes: toMin(e.target.value) })} /> : toClock(s.lead.closes)}</td>
              {edit && <td className="noprint" style={{ whiteSpace: 'nowrap' }}><button onClick={() => change(s.lead.id, { closed: true })}>Cancel visit</button> {s.lead.lat && <a className="small" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${s.lead.lat},${s.lead.lon}`}>Navigate</a>}</td>}</tr>)}
            <tr><td></td><td>Return to depot</td><td></td><td className="n">{km(r.back)}</td><td className="n">{toClock(r.returnAt)}</td><td colSpan={edit ? 5 : 4}></td></tr>
          </tbody></table></div>
        </section>)}
      </>}
      {tab === 'leads' && <Leads all={all} isHotels={isHotels} route={plan.stops} />}
      {tab === 'calc' && <Calculus />}
      {tab === 'tests' && <Tests />}
    </main>
  )
}

function Leads({ all, isHotels, route }) {
  const [q, setQ] = useState('')
  const [band, setBand] = useState('any')
  const order = new Map(route.map((s, i) => [s.id, i + 1]))
  const list = all.filter((l) => (band === 'any' || l.band === band) && (l.name + l.id).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  const count = (b) => all.filter((l) => l.band === b).length
  const m = hotelData.meta
  return (
    <section className="card">
      <h2>{all.length} leads: {count('High')} High, {count('Medium')} Medium, {count('Low')} Low</h2>
      <p className="small soft">{isHotels
        ? `Found ${m.found} hotels on OpenStreetMap and read ${m.websites_read} hotel websites (scraped ${m.scraped_at}). Removed ${hotelData.removed.length} repeated listings. ${m.with_rooms} hotels have a known room count; the rest get 0 demand points instead of a guess. Demand assumes half a case per room each week. Meeting hours are assumed.`
        : `${SAMPLE.total} rows. Removed ${SAMPLE.removed.map((r) => `${r.id} (same site as ${r.keptId})`).join(', ')}.`}</p>
      <div className="bar"><input type="search" placeholder="Search by name or ID" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} /><Seg label="Priority" items={{ any: 'All', High: 'High', Medium: 'Medium', Low: 'Low' }} value={band} set={setBand} /></div>
      <div className="scroll tall"><table><thead><tr><th>Lead</th><th>Type</th><th className="n">Points</th><th>Priority</th><th>Why</th><th className="n">On route</th></tr></thead><tbody>
        {list.map((l) => <tr key={l.id}><td><b>{l.name}</b><br /><span className="small soft">{l.id}{l.source && <> · <a href={l.source} target="_blank" rel="noreferrer">source</a></>}</span></td><td>{l.type}</td><td className="n">{l.score}</td><td className="band">{l.band}</td>
          <td><ul className="why">{l.why.map((w, i) => <li key={i}>{w.text || w}{w.url && <> <a href={w.url} target="_blank" rel="noreferrer">page</a></>}</li>)}</ul></td><td className="n">{order.has(l.id) ? `Stop ${order.get(l.id)}` : l.score < 4 ? 'Low priority' : 'Not chosen'}</td></tr>)}
      </tbody></table></div>
      {!list.length && <p>No leads match. Clear the search or pick another priority.</p>}
    </section>
  )
}

function Tests() {
  const res = useMemo(() => runChecks(csv, HOTELS), [])
  return (
    <section className="card"><h2>{res.filter((r) => r.pass).length} of {res.length} checks pass</h2>
      <p className="small soft">These run now, in your browser, on the same code that plans the route.</p>
      <div className="scroll"><table><thead><tr><th>Check</th><th>Expected</th><th>Model gave</th><th>Result</th></tr></thead><tbody>
        {res.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.expected}</td><td>{r.actual}</td><td className={'band ' + (r.pass ? 'good' : 'bad')}>{r.pass ? 'Pass' : 'Fail'}</td></tr>)}
      </tbody></table></div></section>
  )
}
