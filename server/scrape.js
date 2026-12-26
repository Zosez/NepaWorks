// Runs the existing Python scraper as a job and imports the result.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { importLeads } from './db.js'
import { retryRoute } from './assign.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const COOLDOWN = 10 * 60e3 // a rep's route never triggers scraping more often than this

function python() {
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs/Python/Python312/python.exe')
  return process.env.PYTHON || (fs.existsSync(local) ? local : process.platform === 'win32' ? 'python' : 'python3')
}
const run = (args) => new Promise((ok, no) => execFile(python(), ['-X', 'utf8', ...args], { cwd: ROOT, timeout: 5 * 60e3, windowsHide: true }, (e, out, err) => (e ? no(new Error((err || out || e.message).trim().split('\n').at(-1).slice(0, 300))) : ok(out))))

// Uses its own files, so the offline demo's data is never overwritten.
export async function runPython() {
  const dir = path.join(ROOT, 'data/jobs')
  fs.mkdirSync(dir, { recursive: true })
  const f = (n) => path.join(dir, n)
  await run(['scraper/scrape.py', '--out', f('raw.json')])
  await run(['scraper/build_leads.py', '--raw', f('raw.json'), '--csv', f('leads.csv'), '--json', f('leads.json')])
  return JSON.parse(fs.readFileSync(f('leads.json'), 'utf8')).leads
}

export function nextRun(time, everyDays, now = new Date()) {
  const [h, m] = time.split(':').map(Number)
  const d = new Date(now)
  d.setHours(h, m, 0, 0)
  if (d <= now) d.setDate(d.getDate() + everyDays)
  return d.getTime()
}

export function createScraper(db, fetchLeads = runPython) {
  let job = null
  const settle = () => { for (const r of db.prepare("SELECT id FROM routes WHERE status = 'searching' AND ended_at IS NULL").all()) retryRoute(db, r.id) }

  function start(reason) {
    if (job) return job
    const id = db.prepare("INSERT INTO scrape_runs (reason, status, started_at) VALUES (?, 'running', ?)").run(reason, Date.now()).lastInsertRowid
    const end = (status, r, message) => db.prepare('UPDATE scrape_runs SET status = ?, added = ?, updated = ?, message = ?, finished_at = ? WHERE id = ?').run(status, r.added, r.updated, message, Date.now(), id)
    job = (async () => {
      try {
        end('ok', importLeads(db, await fetchLeads()), '')
      } catch (e) {
        console.error('Scraping failed:', e.message)
        end('failed', { added: 0, updated: 0 }, e.message)
      } finally {
        job = null
        settle()
      }
    })()
    return job
  }
  return {
    start,
    running: () => !!job,
    // A route found no leads: scrape again unless we did so moments ago.
    forRoute(routeId) {
      const last = db.prepare("SELECT MAX(finished_at) t FROM scrape_runs WHERE status = 'ok'").get().t
      if (!job && last && Date.now() - last < COOLDOWN) return retryRoute(db, routeId)
      start('No leads on a route')
    },
    tick() {
      const s = db.prepare('SELECT * FROM scrape_schedule').get()
      if (!s.enabled || s.next_run_at > Date.now()) return
      db.prepare('UPDATE scrape_schedule SET next_run_at = ?').run(nextRun(s.time, s.every_days))
      start('Schedule')
    },
    recover() { // after a restart
      db.prepare("UPDATE scrape_runs SET status = 'failed', message = 'The server stopped during this run.', finished_at = ? WHERE status = 'running'").run(Date.now())
      settle()
    },
  }
}
