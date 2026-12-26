import { useCallback, useEffect, useRef, useState } from 'react'

export async function api(method, url, body) {
  let r
  try {
    r = await fetch('/api' + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) })
  } catch { throw new Error('Cannot reach the server. Check that it is running.') }
  const data = await r.json().catch(() => null)
  if (r.status === 401 && !['/login', '/me', '/signup'].includes(url)) window.dispatchEvent(new Event('logged-out'))
  if (!r.ok) throw Object.assign(new Error(data?.error || 'Something went wrong. Please try again.'), { status: r.status })
  return data
}

// Runs one action at a time and reports its loading, success and error states.
export function useAction() {
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState(null)
  const run = async (name, fn, done) => {
    setBusy(name); setMsg(null)
    try { await fn(); if (done) setMsg({ ok: true, text: done }); return true } catch (e) { setMsg({ ok: false, text: e.message }); return false } finally { setBusy('') }
  }
  return { busy, run, note: msg && <div className={'notice ' + (msg.ok ? 'ok' : 'err')} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div> }
}

// Loads data, and again every `every` ms when set.
export function useLoad(url, every) {
  const [state, setState] = useState({ data: null, error: '' })
  const latest = useRef('')
  const load = useCallback(async () => {
    latest.current = url
    try { const data = await api('GET', url); if (latest.current === url) setState({ data, error: '' }) } catch (e) { if (latest.current === url) setState((s) => ({ ...s, error: e.message })) }
  }, [url])
  useEffect(() => { load(); if (!every) return; const t = setInterval(load, every); return () => clearInterval(t) }, [load, every])
  return { ...state, load }
}

export const Priority = ({ value }) => <span className={'badge ' + (value === 'High' ? 'high' : 'low')}>{value === 'High' ? '▲ High' : 'Low'}</span>
export const PriorityPick = ({ value, onChange, disabled }) => <span className="seg small" role="group" aria-label="Priority">{['High', 'Low'].map((p) => <button type="button" key={p} disabled={disabled} aria-pressed={p === value} onClick={() => p !== value && onChange(p)}>{p === 'High' ? '▲ High' : 'Low'}</button>)}</span>
export const when = (t) => (t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never')
export const Loading = ({ error }) => <p className={error ? 'bad' : 'soft'} role="status">{error || 'Loading…'}</p>

export function Remarks({ list, onAdd, onEdit }) {
  const [text, setText] = useState(''), [edit, setEdit] = useState(null)
  const a = useAction()
  return (
    <div className="remarks">
      <h3>Remarks</h3>
      {!list.length && <p className="small soft">No remarks yet.</p>}
      <ul>{list.map((r) => <li key={r.id}>
        {edit?.id === r.id
          ? <form onSubmit={async (e) => { e.preventDefault(); if (await a.run('edit', () => onEdit(r.id, edit.body), 'Remark updated.')) setEdit(null) }}>
            <textarea aria-label="Edit remark" maxLength="1000" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            <button disabled={!!a.busy || !edit.body.trim()}>{a.busy === 'edit' ? 'Saving…' : 'Save'}</button> <button type="button" onClick={() => setEdit(null)}>Cancel</button></form>
          : <><span className="body">{r.body}</span><span className="small soft">{r.author}, {when(r.created_at)}{r.updated_at && ' (edited)'} {onEdit && <button className="link" onClick={() => setEdit({ id: r.id, body: r.body })}>Edit</button>}</span></>}
      </li>)}</ul>
      <form onSubmit={async (e) => { e.preventDefault(); if (await a.run('add', () => onAdd(text), 'Remark added.')) setText('') }}>
        <textarea aria-label="New remark" placeholder="Add a remark" maxLength="1000" value={text} onChange={(e) => setText(e.target.value)} />
        <button disabled={!!a.busy || !text.trim()}>{a.busy === 'add' ? 'Saving…' : 'Add remark'}</button>
      </form>
      {a.note}
    </div>
  )
}
