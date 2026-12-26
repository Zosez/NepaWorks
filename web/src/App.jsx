import { useMemo, useState } from 'react'
import csv from './data/sample.csv?raw'
import hotelData from './data/hotels.json'
import { parseSample } from './lib/sample.js'
import { loadHotels } from './lib/hotels.js'
import roads from './data/roads.json'
import { solveFrom, safePlan, schedule, nearestFirst, onTimeChance, restOfDay, whyNot, TRAFFIC, bestDuration, pointsCeiling, toClock, toMin } from './lib/solver.js'
import { runChecks } from './lib/checks.js'
import { StreetMap, GridMap } from './Map.jsx'
import Calculus from './Calculus.jsx'

const HOTELS = loadHotels(hotelData, roads)
const SAMPLE = parseSample(csv)
const DAYS = { full: { label: 'Full day', start: 540, end: 1020, maxStops: 12 }, morning: { label: 'Morning', start: 540, end: 720, maxStops: 5 } }
const VISIT = bestDuration()
const TABS = { plan: 'Route', leads: 'Leads', how: 'How it works' }
const Seg = ({ items, value, set, label }) => <div className="seg" role="group" aria-label={label}>{Object.entries(items).map(([k, v]) => <button key={k} aria-pressed={k === value} onClick={() => set(k)}>{v}</button>)}</div>
const NONE = []
const km = (n) => n.toFixed(1)
const RESULTS = ['Interested', 'Follow up', 'Not interested']
const EMPTY = { changes: {}, log: [], lock: [] } // lock = visits that a replan must keep
const lockLog = (c) => ({ ...c, lock: c.log.map((l) => l.id) })
const STORE = 'route-planner-v1'
const load = () => {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(STORE)) || {}).map(([k, c]) => [k, lockLog(c)])) } catch { return {} }
}

export default function App() {
  const [source, setSource] = useState('hotels')
  const [day, setDay] = useState('full')
  const [tab, setTab] = useState('plan')
  const [saved, setSaved] = useState(load)
  const [traffic, setTrafficRaw] = useState('normal')
  const [useRoads, setRoadsRaw] = useState(true)
  const [safe, setSafeRaw] = useState(true)
  const [street, setStreet] = useState(location.protocol !== 'file:' && navigator.onLine)
  const [showBase, setShowBase] = useState(false)
  const isHotels = source === 'hotels'
  const all = isHotels ? HOTELS : SAMPLE.leads
  const key = `${source}-${day}`
  const { changes, log, lock } = saved[key] || EMPTY
  const update = (fn) => {
    const next = { ...saved, [key]: fn(saved[key] || EMPTY) }
    setSaved(next)
    try { localStorage.setItem(STORE, JSON.stringify(next)) } catch { /* private mode: results last until the page closes */ }
  }
  // Any setting that replans the day first locks the visits already made.
  const replan = (set) => (v) => { update(lockLog); set(v) }
  const setTraffic = replan(setTrafficRaw), setRoads = replan(setRoadsRaw), setSafe = replan(setSafeRaw)
  const change = (id, v) => update((c) => lockLog({ ...c, changes: { ...c.changes, [id]: v } }))
  const logVisit = (id, result) => update((c) => ({ ...c, log: [...c.log, { id, result }] }))
  const undoLog = () => update((c) => { const l = c.log.slice(0, -1); return { ...c, log: l, lock: c.lock.filter((x) => l.some((y) => y.id === x)) } })
  const reset = () => { update((c) => lockLog({ ...c, changes: {} })); setTrafficRaw('normal') }

  const useSafe = isHotels && safe
  const leads = useMemo(() => all.filter((l) => !changes[l.id]?.closed).map((l) => (changes[l.id]?.closes ? { ...l, closes: changes[l.id].closes } : l)), [all, changes])
  const opt = useMemo(() => ({ ...DAYS[day], visit: VISIT, minPerKm: TRAFFIC[traffic], road: isHotels && useRoads ? roads.tenMetres : undefined }), [day, traffic, isHotels, useRoads])
  const make = (ls, o, done) => (useSafe ? safePlan(ls, o, done) : solveFrom(ls, o, done))
  const changed = traffic !== 'normal' || Object.keys(changes).length > 0
  const plan = useMemo(() => make(leads, opt, lock.map((x) => leads.find((l) => l.id === x)).filter(Boolean)), [leads, opt, lock, useSafe]) // eslint-disable-line
  const before = useMemo(() => (changed ? make(all, { ...opt, minPerKm: TRAFFIC.normal }, []) : null), [all, opt, changed, useSafe]) // eslint-disable-line
  const original = before || plan
  const base = useMemo(() => (isHotels ? nearestFirst(leads, opt) : ['L01', 'L05', 'L03', 'L09'].map((i) => SAMPLE.leads.find((l) => l.id === i)).map((l) => (changes[l.id]?.closes ? { ...l, closes: changes[l.id].closes } : l))), [isHotels, leads, opt, changes])
  const A = schedule(plan.stops, opt), B = schedule(base, opt)
  const chance = useMemo(() => Math.round(onTimeChance(...restOfDay(plan.stops, opt, log.length)) * 100), [plan, opt, log.length])
  const baseChance = useMemo(() => Math.round(onTimeChance(base, opt) * 100), [base, opt])
  const baseClosed = base.filter((l) => changes[l.id]?.closed)
  const baseOk = B.feasible && !baseClosed.length
  const oldPlan = schedule(original.stops.map((s) => leads.find((l) => l.id === s.id)).filter(Boolean), opt)
  const lost = original.stops.filter((s) => changes[s.id]?.closed)
  const baseName = isHotels ? 'Nearest-first route' : 'Current route'
  const ceiling = pointsCeiling(leads, opt)
  const download = () => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = [['Stop', 'Business', 'Phone', 'Result'], ...log.map((l, i) => { const h = all.find((x) => x.id === l.id); return [i + 1, h.name, h.phone, l.result] })]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }))
    a.download = 'visit-results.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const proof = useSafe && plan.margin ? `This route keeps ${plan.margin} minutes in hand, so normal delays are less likely to break it.${A.points === ceiling ? ` It still earns the most points any ${opt.maxStops}-stop route can.` : ''}`
    : plan.method === 'exact' ? 'Proven best: the search covered every route that could win.'
    : A.points === ceiling ? `No ${opt.maxStops}-stop route can score more than ${ceiling} points. The distance comes from a shortcut search, so a slightly shorter order may exist.`
      : 'Found with a shortcut search, so a slightly better route may exist.'

  return (
    <main>
      <header>
        <h1>{isHotels ? 'Hotel sales route' : 'Sample lead route'}</h1>
        <div className="noprint"><Seg label="View" items={TABS} value={tab} set={setTab} /></div>
      </header>

      {tab === 'plan' && <>
        <div className="bar noprint">
          <Seg label="Working day" items={{ full: 'Full day', morning: 'Morning only' }} value={day} set={setDay} />
          <label>Traffic <Seg label="Traffic" items={{ normal: 'Normal', busy: 'Busy', jam: 'Jam' }} value={traffic} set={setTraffic} /></label>
          {changed && <button onClick={reset}>Undo changes</button>}
          <button onClick={() => window.print()}>Print</button>
        </div>
        {plan.stops.length ? <section className="card">
          <p className="rec"><b>Visit these {A.visits} {isHotels ? 'hotels' : 'businesses'} for {VISIT} minutes each and be back by {toClock(A.returnAt)}.</b></p>
          <div className="stats">
            <div><b>{A.points}</b> priority points<br /><span className="small soft">{baseOk ? `${baseName}: ${B.points}` : `${baseName}: no longer works`}</span></div>
            <div><b>{km(A.km)}</b> km of driving<br /><span className="small soft">{baseOk ? `${baseName}: ${km(B.km)}` : `${baseName}: no longer works`}</span></div>
            <div><b>{chance}%</b> chance of staying on time<br /><span className="small soft">{baseOk ? `${baseName}: ${baseChance}%` : `${baseName}: no longer works`}</span></div>
          </div>
          {!A.feasible && <p className="bad" style={{ margin: '12px 0 0' }}>This day no longer fits: {A.problems[0]}.</p>}
        </section> : <section className="card"><p className="rec">No route fits. Undo a change or choose lighter traffic.</p></section>}
        {changed && <div className="notice" role="status"><b>Route updated.</b> {lost.length ? `Skipped ${lost.map((s) => s.name).join(', ')}. ` : ''}Points went from {original.stops.reduce((n, s) => n + s.score, 0)} to {A.points}.{!lost.length && !oldPlan.feasible && ` The old route would fail: ${oldPlan.problems[0]}.`}</div>}
        <div className="two">
          <section className="card">
            <ol className="stops">
              <li><span className="time">{toClock(opt.start)}</span><span className="pin depot">D</span><span className="grow">Leave the depot</span></li>
              {A.rows.map((s, i) => <li key={s.lead.id}><span className="time">{toClock(s.begin)}</span><span className="pin">{i + 1}</span>
                <span className="grow"><b>{s.lead.name}</b><br /><span className="small soft">{s.lead.score} points{s.lead.phone && ` · ${s.lead.phone.split(';')[0]}`}{s.lead.lat && <span className="noprint"> · <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${s.lead.lat},${s.lead.lon}`}>Directions</a></span>}</span></span>
                {i < log.length
                  ? <span className="small"><b>{log[i].result}</b>{i === log.length - 1 && <> <button className="noprint" onClick={undoLog}>Undo</button></>}</span>
                  : <button className="noprint" aria-label={`Skip ${s.lead.name}`} onClick={() => change(s.lead.id, { closed: true })}>Skip</button>}
                {i === log.length && <span className="log noprint"><span className="small soft">How did it go?</span> {RESULTS.map((r) => <button key={r} onClick={() => logVisit(s.lead.id, r)}>{r}</button>)}</span>}</li>)}
              <li><span className="time">{toClock(A.returnAt)}</span><span className="pin depot">D</span><span className="grow">Back at the depot</span></li>
            </ol>
            {log.length > 0 && <div className="bar noprint" style={{ margin: '10px 0 0' }}><span>{log.length} of {A.visits} visits done, {log.filter((l) => l.result === 'Interested').length} interested</span><button onClick={download}>Download results</button><button onClick={() => update((c) => ({ ...c, log: [], lock: [] }))}>Clear results</button></div>}
          </section>
          <section className="card sticky">
            {isHotels && street ? <StreetMap depot={hotelData.depot} leads={leads} ours={plan.stops} base={showBase ? base : NONE} /> : <GridMap leads={leads} ours={plan.stops} base={showBase ? base : NONE} />}
            <div className="bar small noprint" style={{ margin: '10px 0 0' }}>
              <label><input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} /> <span className="key" style={{ background: 'var(--base)', margin: 0 }} /> Show {baseName.toLowerCase()}</label>
              {isHotels && <label><input type="checkbox" checked={street} onChange={(e) => setStreet(e.target.checked)} /> Street map</label>}
            </div>
            <p className="small soft" style={{ margin: '6px 0 0' }}>Lines show visit order. {opt.road ? 'Distances follow real roads.' : 'Distances use the grid rule from the brief.'}</p>
          </section>
        </div>

        <details className="card"><summary>Compare the two routes</summary>
          <div className="scroll"><table><thead><tr><th></th><th className="n">Our route</th><th className="n">{baseName}</th></tr></thead><tbody>
            {[['Priority points', (r) => r.points], ['Visits', (r) => r.visits], ['Distance (km)', (r) => km(r.km)], ['Driving (min)', (r) => Math.round(r.drive)], ['Waiting (min)', (r) => Math.round(r.wait)], ['Back at depot', (r) => toClock(r.returnAt)], ['Spare time (min)', (r) => Math.round(r.slack)]]
              .map(([n, f]) => <tr key={n}><td>{n}</td><td className="n"><b>{f(A)}</b></td><td className="n">{f(B)}</td></tr>)}
            <tr><td>Chance of staying on time</td><td className="n"><b>{chance}%</b></td><td className="n">{baseOk ? `${baseChance}%` : '-'}</td></tr>
            <tr><td>Works within the rules</td><td className={'n ' + (A.feasible ? 'good' : 'bad')}>{A.feasible ? 'Yes' : 'No'}</td><td className={'n ' + (baseOk ? 'good' : 'bad')}>{baseOk ? 'Yes' : 'No'}</td></tr>
          </tbody></table></div>
          <p className="small soft" style={{ marginTop: 10 }}>{isHotels ? 'These hotels have no existing route, so we compare with a rep who always drives to the nearest suitable hotel.' : 'The current route comes from the brief: L01, L05, L03, L09.'} {proof}</p>
          <p className="small soft">The chance comes from 1,000 simulated days. Each drive takes 80% to 200% of the planned time and each visit 15 to 30 minutes. These ranges are our assumptions. A day counts only if every visit ends before closing time.</p>
        </details>
        <details className="card"><summary>Full timings and closing times</summary>
          <p className="small soft">Change a closing time to see the route update.</p>
          <Timings title="Our route" r={A} change={change} /><Timings title={baseName} r={B} />
        </details>
        <details className="card noprint"><summary>More options</summary>
          <div className="bar" style={{ margin: '12px 0 0' }}>
            {isHotels && <><label><input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /> Leave room for delays</label><label><input type="checkbox" checked={useRoads} onChange={(e) => setRoads(e.target.checked)} /> Use real road distances</label></>}
            <label>Leads <select value={source} onChange={(e) => { setSource(e.target.value); setDay(e.target.value === 'hotels' ? 'full' : 'morning') }}><option value="hotels">Kathmandu hotels (scraped)</option><option value="sample">NEPA Works sample file</option></select></label>
          </div>
        </details>
      </>}
      {tab === 'leads' && <Leads all={all} isHotels={isHotels} route={plan.stops} leads={leads} opt={opt} fixed={log.length} />}
      {tab === 'how' && <>
        <section className="card"><h2>Three steps</h2><ol className="steps">
          <li><b>Find and score.</b> We collect hotels from OpenStreetMap and their own websites. Product fit earns up to 6 points and weekly demand up to 3.</li>
          <li><b>Set the visit length.</b> Calculus shows which allowed length is worth most.</li>
          <li><b>Plan the day.</b> The search picks the most points that fit opening hours and the return time, then prefers less driving. For hotels it also leaves time for delays.</li></ol></section>
        <Calculus /><Tests /></>}
    </main>
  )
}

function Timings({ title, r, change }) {
  return (
    <><h3>{title}</h3><div className="scroll"><table><thead><tr><th>Business</th><th className="n">Drive km</th><th className="n">Arrive</th><th className="n">Start</th><th className="n">Finish</th><th className="n">Wait</th><th>Closes</th></tr></thead><tbody>
      {r.rows.map((s, i) => <tr key={s.lead.id}><td>{i + 1}. {s.lead.name} <span className="small soft">{s.lead.id}</span></td><td className="n">{km(s.leg)}</td><td className="n">{toClock(s.arrive)}</td><td className="n">{toClock(s.begin)}</td><td className="n">{toClock(s.finish)}</td><td className="n">{Math.round(s.wait)}</td>
        <td>{change ? <input type="time" aria-label={`Closing time for ${s.lead.name}`} value={toClock(s.lead.closes)} onChange={(e) => e.target.value && change(s.lead.id, { closes: toMin(e.target.value) })} /> : toClock(s.lead.closes)}</td></tr>)}
      <tr><td>Return to depot</td><td className="n">{km(r.back)}</td><td className="n">{toClock(r.returnAt)}</td><td colSpan="4"></td></tr>
    </tbody></table></div></>
  )
}

function Why({ lead, stops, opt, fixed }) {
  const w = whyNot(lead, stops, opt, fixed)
  const sign = (n, unit) => (n === 0 ? `no change in ${unit}` : `${n > 0 ? '+' : ''}${unit === 'km' ? n.toFixed(1) : n} ${unit}`)
  if (w.kind === 'low') return 'It scores under 4 points, so the rules leave it out.'
  if (w.kind === 'time') return `It does not fit the day: ${w.problem}.`
  return `Best swap: replace ${w.out.name}. Result: ${sign(w.points, 'points')}, ${sign(w.km, 'km')}.`
}

function Leads({ all, isHotels, route, leads, opt, fixed }) {
  const [open, setOpen] = useState(null)
  const [q, setQ] = useState('')
  const [band, setBand] = useState('High')
  const live = new Map(leads.map((l) => [l.id, l]))
  const order = new Map(route.map((s, i) => [s.id, i + 1]))
  const list = all.filter((l) => (band === 'any' || l.band === band) && (l.name + l.id).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  const count = (b) => all.filter((l) => l.band === b).length
  const m = hotelData.meta
  return (
    <section className="card">
      <h2>{all.length} leads found, {count('High')} are high priority</h2>
      <details className="small soft" style={{ marginBottom: 12 }}><summary>Where this data comes from</summary><p>{isHotels
        ? `Found ${m.found} hotels on OpenStreetMap and read ${m.websites_read} hotel websites (scraped ${m.scraped_at}). Removed ${hotelData.removed.length} repeated listings. ${m.with_rooms} hotels have a known room count; the rest get 0 demand points instead of a guess. Demand assumes half a case per room each week. Meeting hours are assumed.`
        : `${SAMPLE.total} rows. Removed ${SAMPLE.removed.map((r) => `${r.id} (same site as ${r.keptId})`).join(', ')}.`}</p></details>
      <div className="bar"><input type="search" placeholder="Search by name or ID" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} /><Seg label="Priority" items={{ High: `High (${count('High')})`, Medium: `Medium (${count('Medium')})`, Low: `Low (${count('Low')})`, any: 'All' }} value={band} set={setBand} /></div>
      <div className="scroll tall"><table><thead><tr><th>Lead</th><th className="n">Points</th><th>Why this score</th><th className="n">On route</th></tr></thead><tbody>
        {list.map((l) => <tr key={l.id}><td><b>{l.name}</b><br /><span className="small soft">{l.id}{l.source && <> · <a href={l.source} target="_blank" rel="noreferrer">source</a></>}</span></td><td className="n"><b>{l.score}</b></td>
          <td><ul className="why">{l.why.map((w, i) => <li key={i}>{w.text || w}{w.url && <> <a href={w.url} target="_blank" rel="noreferrer">page</a></>}</li>)}</ul></td><td className="n">{order.has(l.id) ? `Stop ${order.get(l.id)}` : !live.has(l.id) ? 'Skipped' : open === l.id ? <span className="answer"><Why lead={live.get(l.id)} stops={route} opt={opt} fixed={fixed} /></span> : <button aria-label={`Why is ${l.name} not on the route?`} onClick={() => setOpen(l.id)}>Why not?</button>}</td></tr>)}
      </tbody></table></div>
      {!list.length && <p>No leads match. Clear the search or pick another priority.</p>}
    </section>
  )
}

function Tests() {
  const res = useMemo(() => runChecks(csv, HOTELS, roads.tenMetres), [])
  return (
    <details className="card"><summary>{res.filter((r) => r.pass).length} of {res.length} automatic checks pass</summary>
      <p className="small soft">These run now, in your browser, on the same code that plans the route.</p>
      <div className="scroll"><table><thead><tr><th>Check</th><th>Expected</th><th>Model gave</th><th>Result</th></tr></thead><tbody>
        {res.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.expected}</td><td>{r.actual}</td><td className={'band ' + (r.pass ? 'good' : 'bad')}>{r.pass ? 'Pass' : 'Fail'}</td></tr>)}
      </tbody></table></div></details>
  )
}
