import { useState } from 'react'
import { V, DURATIONS, T_STAR, bestDuration } from './lib/solver.js'

export default function Calculus() {
  const [t, setT] = useState(null)
  const W = 560, H = 260, X = (v) => 45 + ((v - 10) / 20) * (W - 65), Y = (v) => H - 35 - ((v - 23) / 4.5) * (H - 60)
  const line = Array.from({ length: 81 }, (_, i) => 10 + i / 4).map((v, i) => `${i ? 'L' : 'M'}${X(v)} ${Y(V(v))}`).join('')
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    setT(Math.min(30, Math.max(10, 10 + (((e.clientX - r.left) / r.width) * W - 45) / (W - 65) * 20)))
  }
  const best = bestDuration()
  return (
    <section className="card two">
      <div>
        <h2>How long should each visit last?</h2>
        <p className="formula">V(t) = 75t ÷ (t + 12) − t</p>
        <p className="formula">V′(t) = 900 ÷ (t + 12)² − 1</p>
        <p className="formula">V′(t) = 0 → (t + 12)² = 900 → t = {T_STAR}</p>
        <p className="formula">V″(t) = −1800 ÷ (t + 12)³ &lt; 0, so this is a maximum</p>
        <p>The peak is 18 minutes, but only five lengths are allowed. <b>{best} minutes has the highest value of those</b>, so every stop on both routes uses it. This value is kept separate from priority points.</p>
        <table><thead><tr><th>Minutes</th><th className="n">V(t)</th></tr></thead><tbody>
          {DURATIONS.map((d) => <tr key={d} style={{ fontWeight: d === best ? 700 : 400 }}><td>{d}{d === best ? ' (chosen)' : d === 10 || d === 30 ? ' (endpoint)' : ''}</td><td className="n">{V(d).toFixed(3)}</td></tr>)}
        </tbody></table>
      </div>
      <div>
        <p className="small soft">Net value of a visit, by minutes spent</p>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" onMouseMove={move} onMouseLeave={() => setT(null)} role="img" aria-label="Visit value peaks at 18 minutes">
          {[23, 24, 25, 26, 27].map((v) => <g key={v}><line x1="45" x2={W - 20} y1={Y(v)} y2={Y(v)} stroke="#dde3ea" /><text x="36" y={Y(v) + 4} textAnchor="end" fontSize="12" fill="#5a6675">{v}</text></g>)}
          {DURATIONS.map((v) => <text key={v} x={X(v)} y={H - 12} textAnchor="middle" fontSize="12" fill="#5a6675">{v}</text>)}
          <path d={line} fill="none" stroke="#257de0" strokeWidth="2" />
          {DURATIONS.map((v) => <circle key={v} cx={X(v)} cy={Y(V(v))} r={v === best ? 6 : 4} fill={v === best ? '#257de0' : '#fff'} stroke="#257de0" strokeWidth="2" />)}
          <text x={X(18)} y={Y(27) - 9} textAnchor="middle" fontSize="12" fill="#17202b">Peak at 18</text>
          {t !== null && <g><line x1={X(t)} x2={X(t)} y1="20" y2={H - 30} stroke="#5a6675" strokeDasharray="3 3" /><text x={X(t)} y={H - 45} textAnchor={t > 25 ? 'end' : 'start'} dx={t > 25 ? -6 : 6} fontSize="13" fill="#17202b">{t.toFixed(1)} min: {V(t).toFixed(2)}</text></g>}
        </svg>
      </div>
    </section>
  )
}
