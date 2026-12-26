import { useState } from 'react'
import { api, useAction, useLoad, Loading, when } from './ui.jsx'

export default function Profile({ changed }) {
  const { data: p, error, load } = useLoad('/profile')
  if (!p) return <Loading error={error} />
  return <div className="narrow"><Details key={p.role} p={p} saved={() => { load(); changed() }} /><Password starter={p.starter} saved={() => { load(); changed() }} /></div>
}

function Details({ p, saved }) {
  const admin = p.role === 'admin'
  const [f, setF] = useState({ name: p.name, phone: p.phone, ...(admin ? { job_title: p.job_title } : {}) })
  const a = useAction()
  const field = (k, label, more) => <label>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...more} /></label>
  return (
    <section className="card"><h2>{admin ? 'Admin profile' : 'Sales representative profile'}</h2>
      <dl className="kv"><dt>Username</dt><dd>{p.username}</dd><dt>Joined</dt><dd>{when(p.created_at)}</dd>
        {!admin && <><dt>Status</dt><dd>{p.available ? 'Available' : 'Unavailable'}</dd>{['Interested', 'Follow up', 'Not interested'].map((r) => [<dt key={r}>{r}</dt>, <dd key={r + 'n'}>{p.results[r] || 0} {p.results[r] === 1 ? 'visit' : 'visits'}</dd>])}</>}</dl>
      <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (await a.run('p', () => api('PATCH', '/profile', f), 'Profile saved.')) saved() }}>
        {field('name', 'Name', { required: true, maxLength: 100 })}{field('phone', 'Phone', { type: 'tel', maxLength: 40 })}{admin && field('job_title', 'Job title', { maxLength: 100 })}
        <div><button className="primary" disabled={!!a.busy}>{a.busy ? 'Saving…' : 'Save profile'}</button></div></form>{a.note}</section>
  )
}

const EMPTY = { current: '', next: '', again: '' }
function Password({ starter, saved }) {
  const [f, setF] = useState(EMPTY)
  const a = useAction(), differs = f.again && f.next !== f.again
  const field = (k, label, auto) => <label>{label}<input required type="password" minLength={k === 'current' ? undefined : 8} autoComplete={auto} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <section className="card"><h2>Change password</h2>
      {!!starter && <div className="notice err">You are still using the starter password. Change it before others use this system.</div>}
      <form className="fields" onSubmit={async (e) => { e.preventDefault(); if (!differs && await a.run('w', () => api('POST', '/profile/password', { current: f.current, next: f.next }), 'Password changed. Other devices were logged out.')) { setF(EMPTY); saved() } }}>
        {field('current', 'Current password', 'current-password')}{field('next', 'New password (8 or more characters)', 'new-password')}{field('again', 'New password again', 'new-password')}
        {differs && <span className="bad small" role="alert">The two new passwords do not match.</span>}
        <div><button className="primary" disabled={!!a.busy || !!differs}>{a.busy ? 'Saving…' : 'Change password'}</button></div></form>{a.note}</section>
  )
}
