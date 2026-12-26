import { Component, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import '../index.css'
import './portal.css'
import { api, useAction, Loading } from './ui.jsx'
import Admin from './Admin.jsx'
import Rep from './Rep.jsx'
import Profile from './Profile.jsx'

// If a page part fails to display, offer a way back instead of a blank screen.
class Safe extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <main><section className="card"><h1>This page could not be shown</h1><p>Your saved data is safe.</p><button className="primary" onClick={() => location.reload()}>Reload page</button></section></main>
  }
}

function Welcome({ done, ended }) {
  const [signup, setSignup] = useState(false)
  const [f, setF] = useState({ name: '', phone: '', username: '', password: '' })
  const a = useAction()
  const field = (k, label, more) => <label>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...more} /></label>
  const submit = async (e) => {
    e.preventDefault()
    if (await a.run('in', () => (signup ? api('POST', '/signup', f) : api('POST', '/login', { username: f.username, password: f.password })))) done()
  }
  return (
    <section className="card login"><h1>{signup ? 'Create a sales rep account' : 'Lead Route Manager'}</h1>
      <p className="soft">{signup ? 'You can choose your route right after signing up.' : ended ? 'Your session ended. Please log in again.' : 'Log in to continue.'}</p>
      <form className="fields" onSubmit={submit}>
        {signup && <>{field('name', 'Full name', { required: true, maxLength: 100, autoComplete: 'name' })}{field('phone', 'Phone (optional)', { type: 'tel', maxLength: 40, autoComplete: 'tel' })}</>}
        {field('username', 'Username', { required: true, maxLength: 40, autoComplete: 'username', autoCapitalize: 'none' })}
        {field('password', signup ? 'Password (8 or more characters)' : 'Password', { required: true, type: 'password', minLength: signup ? 8 : undefined, autoComplete: signup ? 'new-password' : 'current-password' })}
        <button className="primary big" disabled={!!a.busy}>{a.busy ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}</button></form>{a.note}
      <p style={{ margin: '16px 0 0' }}>{signup ? 'Already have an account?' : 'New sales rep?'} <button className="link" onClick={() => setSignup(!signup)}>{signup ? 'Log in instead' : 'Create an account'}</button></p></section>
  )
}

function Portal() {
  const [me, setMe] = useState(undefined), [error, setError] = useState(''), [ended, setEnded] = useState(false), [profile, setProfile] = useState(false)
  const load = () => api('GET', '/me').then((u) => { setMe(u); setEnded(false); setError('') }, (e) => (e.status === 401 ? setMe(null) : setError(e.message)))
  useEffect(() => { load(); const out = () => { setMe(null); setEnded(true) }; window.addEventListener('logged-out', out); return () => window.removeEventListener('logged-out', out) }, [])
  if (me === undefined) return <main><Loading error={error} /></main>
  if (!me) return <main><Welcome done={() => { setProfile(false); load() }} ended={ended} /></main>
  const home = me.role === 'admin' ? 'Admin dashboard' : 'My route'
  return (
    <main><header><h1>{profile ? 'My profile' : home}</h1><div className="bar" style={{ margin: 0 }}><span className="soft">{me.name}</span><button onClick={() => setProfile(!profile)}>{profile ? `Back to ${me.role === 'admin' ? 'dashboard' : 'route'}` : 'Profile'}</button><button onClick={() => api('POST', '/logout', {}).finally(() => { setMe(null); setEnded(false) })}>Log out</button></div></header>
      {profile ? <Profile changed={load} /> : me.role === 'admin' ? <Admin /> : <Rep />}</main>
  )
}
createRoot(document.getElementById('root')).render(<Safe><Portal /></Safe>)
