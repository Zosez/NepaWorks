import { useEffect, useRef, useState } from 'react'
import { toClock } from '../lib/solver.js'
import { api, useAction, useLoad, Priority, PriorityPick, Remarks, Loading, when } from './ui.jsx'

const TABS = { overview: 'Overview', leads: 'Leads', reps: 'Representatives', scraping: 'Scraping' }
const seen = (r) => (!r.active ? 'Account off' : r.last_seen_at && Date.now() - r.last_seen_at < 120e3 ? 'Online' : `Last seen: ${when(r.last_seen_at)}`)

export default function Admin() {
  const [tab, setTab] = useState('overview'), [view, setView] = useState(null)
  const openRep = (r) => { setView(r.id); setTab('reps') }
  const { data: o, error, load } = useLoad('/admin/overview', 5000)
  if (!o) return <Loading error={error} />
  return (
    <>
      <div className="bar"><div className="seg" role="group" aria-label="View">{Object.entries(TABS).map(([k, v]) => <button key={k} aria-pressed={k === tab} onClick={() => setTab(k)}>{v}</button>)}</div><a href="/planner" target="_blank" rel="noreferrer">Open route planner</a></div>
      {error && <div className="notice err" role="alert">{error}</div>}
      {tab === 'overview' && <Overview o={o} load={load} go={setTab} openRep={openRep} />}
      {tab === 'leads' && <Leads reps={o.reps.filter((r) => r.active)} limit={o.limit} reload={load} />}
      {tab === 'reps' && <Reps reps={o.reps} limit={o.limit} load={load} view={view} setView={setView} />}
      {tab === 'scraping' && <Scraping o={o} load={load} />}
    </>
  )
}

function Overview({ o, load, go, openRep }) {
  const a = useAction(), s = o.schedule
  return (
    <>
      {o.alerts.map((x) => <div className="notice err between bar" role="alert" key={x.id}><span>{x.message} <span className="small">({when(x.created_at)})</span></span><button disabled={!!a.busy} onClick={async () => { await a.run('x', () => api('POST', `/admin/alerts/${x.id}/dismiss`, {})); load() }}>Dismiss</button></div>)}
      {a.note}
      <section className="card"><div className="stats four">
        <div><b>{o.leads.total}</b> leads</div><div><b>{o.leads.high}</b> high priority</div><div><b>{o.leads.assigned}</b> assigned now</div><div><b>{o.leads.done}</b> visited</div>
      </div></section>
      <section className="card"><h2>Representatives</h2><RepTable reps={o.reps} limit={o.limit} action={(r) => <button onClick={() => openRep(r)}>View leads</button>} /></section>
      <section className="card"><div className="bar between" style={{ margin: 0 }}><span><b>Scraping:</b> {o.scraping ? 'running now' : s.enabled ? `next run ${when(s.next_run_at)}` : 'schedule is off'}</span><button onClick={() => go('scraping')}>Change schedule</button></div></section>
    </>
  )
}

const RepTable = ({ reps, limit, action }) => (!reps.length ? <p>No representatives yet. They can sign up on the login page, or you can add them.</p>
  : <div className="scroll"><table><thead><tr><th>Name</th><th>Status</th><th>Route</th><th className="n">Active leads</th><th className="n">Visited</th>{action && <th></th>}</tr></thead><tbody>
    {reps.map((r) => <tr key={r.id}><td><b>{r.name}</b><br /><span className="small soft">{r.username}{r.phone && ` · ${r.phone}`}</span></td><td>{r.active ? <span className={'state ' + (r.available ? 'on' : 'off')}>{r.available ? 'Available' : 'Unavailable'}</span> : null}<span className="small soft">{seen(r)}</span></td>
      <td>{r.start ? <>{r.start} to {r.destination}<br /><span className="small soft">{r.hours} {r.hours === 1 ? 'hour' : 'hours'}</span>{r.route_status !== 'ready' && <><br /><span className="small bad">{r.route_status === 'searching' ? 'Searching for leads' : 'No leads available'}</span></>}</> : 'Not chosen yet'}</td>
      <td className="n">{r.active_leads} of {limit}</td><td className="n">{r.done_leads}</td>{action && <td className="n">{action(r)}</td>}</tr>)}
  </tbody></table></div>)

function Leads({ reps, limit, reload }) {
  const [q, setQ] = useState(''), [find, setFind] = useState(''), [priority, setPriority] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(0), [open, setOpen] = useState(null)
  useEffect(() => { const t = setTimeout(() => { setFind(q); setPage(0) }, 250); return () => clearTimeout(t) }, [q])
  const { data, error, load } = useLoad('/admin/leads?' + new URLSearchParams({ q: find, priority, status, page }))
  const refresh = () => { load(); reload() }
  const filter = (set) => (e) => { set(e.target.value); setPage(0) }
  return (
    <>
      {open && <Lead key={open} id={open} reps={reps} limit={limit} close={() => setOpen(null)} refresh={refresh} />}
      <section className="card"><h2>{data ? `${data.total} leads` : 'Leads'}</h2>
        <div className="bar"><input type="search" placeholder="Search name or location" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Priority" value={priority} onChange={filter(setPriority)}><option value="">Any priority</option><option>High</option><option>Low</option></select>
          <select aria-label="Status" value={status} onChange={filter(setStatus)}><option value="">Any status</option><option value="free">Not assigned</option><option value="active">Assigned</option><option value="done">Visited</option></select></div>
        {!data || error ? <Loading error={error} /> : !data.leads.length ? <p>No leads match. Clear the search or filters.</p> : <div className="scroll"><table><thead><tr><th>Lead</th><th>Location</th><th>Priority</th><th className="n">Score</th><th>Assigned to</th><th className="n">Remarks</th><th></th></tr></thead><tbody>
          {data.leads.map((l) => <tr key={l.id}><td><b>{l.name}</b></td><td>{l.location}</td><td><Priority value={l.priority} /></td><td className="n">{l.score}</td><td>{l.rep ? <>{l.rep}{l.result && <><br /><span className="small soft">{l.result}</span></>}</> : <span className="soft">Not assigned</span>}</td><td className="n">{l.remarks}</td><td className="n"><button aria-label={`Open ${l.name}`} onClick={() => { setOpen(l.id) }}>Open</button></td></tr>)}
        </tbody></table></div>}
        {data && data.total > data.size && <div className="bar" style={{ margin: '12px 0 0' }}><button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button> Page {page + 1} of {Math.ceil(data.total / data.size)} <button disabled={(page + 1) * data.size >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>}
      </section>
    </>
  )
}

function Lead({ id, reps, limit, close, refresh }) {
  const { data: l, error, load } = useLoad(`/admin/leads/${id}`), places = useLoad('/locations')
  const [form, setForm] = useState(null), [sure, setSure] = useState(false)
  const a = useAction()
  const box = useRef(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, [id, !!l]) // eslint-disable-line
  if (!l) return <section className="card"><Loading error={error} /><button onClick={close}>Close</button></section>
  const save = async (name, fn, done) => { const ok = await a.run(name, fn, done); await load(); refresh(); return ok }
  const field = (k, label, type = 'text') => <label>{label}<input type={type} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>
  return (
    <section className="card focus" ref={box}>
      <div className="bar between"><h2 style={{ margin: 0 }}>{l.name} <Priority value={l.priority} /></h2><button onClick={close}>Close</button></div>
      {a.note}
      <div className="two">
        <div>
          {form ? <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (await save('edit', () => api('PATCH', `/admin/leads/${id}`, form), 'Lead saved.')) setForm(null) }}>
            {field('name', 'Name')}<label>Location<select value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}>{(places.data?.map((p) => p.name) || [form.location]).map((p) => <option key={p}>{p}</option>)}</select></label>{field('phone', 'Phone')}{field('email', 'Email')}{field('website', 'Website')}
            <div><button className="primary" disabled={!!a.busy}>{a.busy === 'edit' ? 'Saving…' : 'Save'}</button> <button type="button" onClick={() => setForm(null)}>Cancel</button></div></form>
            : <><p>{l.location}<br />{l.phone || 'No phone'}<br />{l.email || 'No email'}<br />{l.website ? <a href={l.website} target="_blank" rel="noreferrer">Website</a> : 'No website'} · <a href={l.source} target="_blank" rel="noreferrer">Source</a></p>
              <p className="small"><b>Score {l.score} of 9</b></p><ul className="why">{l.why.map((w, i) => <li key={i}>{w.text}</li>)}</ul>
              <div className="bar" style={{ margin: '12px 0' }}><button onClick={() => setForm({ name: l.name, location: l.location, phone: l.phone, email: l.email, website: l.website })}>Edit details</button>
                {sure ? <><span>Delete this lead?</span><button className="danger" disabled={!!a.busy} onClick={async () => { if (await a.run('del', () => api('DELETE', `/admin/leads/${id}`))) { refresh(); close() } }}>Yes, delete</button><button onClick={() => setSure(false)}>Keep</button></> : <button onClick={() => setSure(true)}>Delete</button>}</div></>}
        </div>
        <div>
          <div className="fields"><div className="fieldlike"><b>Priority</b><PriorityPick value={l.priority} disabled={!!a.busy} onChange={(p) => save('pri', () => api('PATCH', `/admin/leads/${id}`, { priority: p }), 'Priority saved.')} /></div>
            <label>Assigned to<select value={l.owner?.rep_id ?? ''} disabled={!!a.busy} onChange={(e) => save('own', () => api('PUT', `/admin/leads/${id}/assignment`, { repId: e.target.value ? Number(e.target.value) : null }), 'Assignment saved.')}><option value="">Nobody</option>{l.owner && !reps.some((r) => r.id === l.owner.rep_id) && <option value={l.owner.rep_id}>{l.owner.name}</option>}{reps.map((r) => <option key={r.id} value={r.id} disabled={(r.active_leads >= limit || !r.available) && r.id !== l.owner?.rep_id}>{r.name} ({r.available ? `${r.active_leads} of ${limit}` : 'unavailable'})</option>)}</select></label></div>
          {l.owner?.result && <p className="small">Visit result: <b>{l.owner.result}</b></p>}
          <Remarks list={l.remarks} onAdd={async (text) => { await api('POST', `/admin/leads/${id}/remarks`, { text }); await load(); refresh() }} onEdit={async (rid, text) => { await api('PATCH', `/admin/remarks/${rid}`, { text }); await load() }} />
        </div>
      </div>
    </section>
  )
}

const BLANK = { name: '', username: '', phone: '', password: '' }
function Reps({ reps, limit, load, view, setView }) {
  const [form, setForm] = useState(null), [sure, setSure] = useState(null)
  const shown = reps.find((r) => r.id === view)
  const a = useAction(), isNew = form && !form.id
  const input = (k, label, type = 'text', more = {}) => <label>{label}<input type={type} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...more} /></label>
  const remove = async (r) => { setSure(null); if (await a.run('del', () => api('DELETE', `/admin/reps/${r.id}`), `${r.name} was deleted. Their unfinished leads are free again.`)) { if (view === r.id) setView(null); if (form?.id === r.id) setForm(null) } load() }
  const toggle = async (r) => { setSure(null); await a.run('on', () => api('PATCH', `/admin/reps/${r.id}`, { active: !r.active }), r.active ? `${r.name} can no longer log in. Their unfinished leads are free again.` : `${r.name} can log in again.`); load() }
  const submit = async (e) => {
    e.preventDefault()
    const { id, name, username, phone, password } = form
    const ok = await a.run('save', () => (isNew ? api('POST', '/admin/reps', { name, username, phone, password }) : api('PATCH', `/admin/reps/${id}`, { name, phone, ...(password ? { password } : {}) })), isNew ? 'Representative added.' : 'Representative saved.')
    if (ok) setForm(null)
    load()
  }
  return (
    <>
      {a.note}
      {form && <section className="card focus"><h2>{isNew ? 'Add a representative' : `Edit ${form.name}`}</h2><form className="fields" onSubmit={submit}>
        {input('name', 'Name', 'text', { required: true })}{isNew && input('username', 'Username', 'text', { required: true, autoComplete: 'off' })}{input('phone', 'Phone')}{input('password', isNew ? 'Password (8 or more characters)' : 'New password (leave empty to keep)', 'password', { required: isNew, minLength: 8, autoComplete: 'new-password' })}
        <div><button className="primary" disabled={!!a.busy}>{a.busy ? 'Saving…' : 'Save'}</button> <button type="button" onClick={() => setForm(null)}>Cancel</button></div></form></section>}
      {shown && <RepDay key={shown.id} rep={shown} reps={reps.filter((r) => r.active)} limit={limit} reload={load} close={() => setView(null)} />}
      <section className="card"><div className="bar between"><h2 style={{ margin: 0 }}>Representatives</h2><button onClick={() => setForm(BLANK)}>Add representative</button></div>
        {sure && <div className="notice err" role="alert">{sure.what === 'delete' ? <><b>Delete {reps.find((r) => r.id === sure.id)?.name}?</b> This cannot be undone. Their unfinished leads become free. Past remarks and visit results stay, without their name.</> : <><b>Turn off {reps.find((r) => r.id === sure.id)?.name}?</b> They cannot log in, and their unfinished leads become free. You can turn them on again.</>}</div>}
        <RepTable reps={reps} limit={limit} action={(r) => <span className="acts"><button onClick={() => setView(r.id)}>View leads</button><button onClick={() => setForm({ id: r.id, name: r.name, phone: r.phone, password: '' })}>Edit</button>
          {sure?.id === r.id
            ? <><button className="danger" disabled={!!a.busy} onClick={() => (sure.what === 'delete' ? remove(r) : toggle(r))}>{sure.what === 'delete' ? 'Yes, delete' : 'Yes, turn off'}</button><button onClick={() => setSure(null)}>Cancel</button></>
            : <><button disabled={!!a.busy} onClick={() => (r.active ? setSure({ id: r.id, what: 'off' }) : toggle(r))}>{r.active ? 'Turn off' : 'Turn on'}</button><button disabled={!!a.busy} onClick={() => setSure({ id: r.id, what: 'delete' })}>Delete</button></>}</span>} /></section>
    </>
  )
}
function RepDay({ rep, reps, limit, reload, close }) {
  const [open, setOpen] = useState(null)
  const { data: d, error, load } = useLoad(`/admin/reps/${rep.id}/day`, 5000)
  return <>
    {open && <Lead key={open} id={open} reps={reps} limit={limit} close={() => setOpen(null)} refresh={() => { load(); reload() }} />}
    <section className="card focus"><div className="bar between"><h2 style={{ margin: 0 }}>{rep.name}{d?.route && `: ${d.route.start} to ${d.route.destination}`}</h2><button onClick={close}>Close</button></div>
    {!d ? <Loading error={error} /> : !d.route ? <p>No route chosen yet.{d.waiting > 0 && ` ${d.waiting} assigned by you will appear once they confirm one.`}</p> : !d.leads.length ? <p>No leads on this route.</p>
      : <div className="scroll"><table><thead><tr><th>#</th><th>Lead</th><th>Priority</th><th>Planned</th><th>Result</th><th className="n">Remarks</th><th></th></tr></thead><tbody>{d.leads.map((l, i) => <tr key={l.id}><td>{i + 1}</td><td><b>{l.name}</b><br /><span className="small soft">{l.location}</span></td><td><Priority value={l.priority} /></td><td>{toClock(l.begin)}</td><td>{l.result || 'Not visited yet'}</td><td className="n">{l.remarks.length}</td><td className="n"><button aria-label={`Details of ${l.name}`} onClick={() => setOpen(l.id)}>Details</button></td></tr>)}</tbody></table></div>}
  </section></>
}

function Scraping({ o, load }) {
  const s = o.schedule, a = useAction()
  const [f, setF] = useState({ enabled: !!s.enabled, time: s.time, everyDays: s.every_days })
  return (
    <>
      <section className="card"><h2>Schedule</h2><p className="soft">New hotels are added and known ones refreshed. Remarks, priorities, assignments and your edits stay as they are. The server must be running at the chosen time.</p>
        <form className="route" onSubmit={async (e) => { e.preventDefault(); await a.run('s', () => api('PUT', '/admin/schedule', f), f.enabled ? 'Schedule saved.' : 'Schedule turned off.'); load() }}>
          <label>Automatic scraping<select value={f.enabled ? 'on' : 'off'} onChange={(e) => setF({ ...f, enabled: e.target.value === 'on' })}><option value="on">On</option><option value="off">Off</option></select></label>
          <label>How often<select value={f.everyDays} onChange={(e) => setF({ ...f, everyDays: Number(e.target.value) })}>{[1, 2, 3, 7, 14, 30].map((n) => <option key={n} value={n}>{n === 1 ? 'Every day' : `Every ${n} days`}</option>)}</select></label>
          <label>Time<input type="time" required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
          <button className="primary" disabled={!!a.busy}>{a.busy === 's' ? 'Saving…' : 'Save schedule'}</button></form>
        {a.note}<p className="small soft">{s.enabled ? `Next run: ${when(s.next_run_at)}` : 'Automatic scraping is off.'}</p></section>
      <section className="card"><div className="bar between"><h2 style={{ margin: 0 }}>Recent runs</h2><button disabled={o.scraping || !!a.busy} onClick={async () => { await a.run('go', () => api('POST', '/admin/scrape', {}), 'Scraping started. It takes about a minute.'); load() }}>{o.scraping ? 'Scraping…' : 'Scrape now'}</button></div>
        {!o.runs.length ? <p>No runs yet.</p> : <div className="scroll"><table><thead><tr><th>Started</th><th>Reason</th><th>Result</th><th className="n">New</th><th className="n">Refreshed</th></tr></thead><tbody>{o.runs.map((r) => <tr key={r.id}><td>{when(r.started_at)}</td><td>{r.reason}</td><td className={r.status === 'failed' ? 'bad' : ''}>{{ running: 'Running…', ok: 'Finished', failed: `Failed: ${r.message}` }[r.status]}</td><td className="n">{r.added}</td><td className="n">{r.updated}</td></tr>)}</tbody></table></div>}</section>
    </>
  )
}
