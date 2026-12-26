// Database schema and lead import. Uses the SQLite built into Node, so nothing to install.
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'

export const MAX_LEADS = 8

// Each entry runs once, in order. Never edit an old one; add a new one.
const MIGRATIONS = [`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'rep')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    last_seen_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE rep_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE leads (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    lat REAL NOT NULL, lon REAL NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
    opens TEXT NOT NULL, closes TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
    rooms INTEGER, demand INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL, why TEXT NOT NULL DEFAULT '[]',
    priority TEXT NOT NULL DEFAULT 'Low' CHECK (priority IN ('High', 'Low')),
    edited INTEGER NOT NULL DEFAULT 0,   -- 1 = an admin changed the details, so scraping must not overwrite them
    deleted_at INTEGER,                  -- kept as a row so scraping does not bring a deleted lead back
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX leads_location ON leads(location) WHERE deleted_at IS NULL;
  CREATE TABLE lead_remarks (
    id INTEGER PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
    created_at INTEGER NOT NULL, updated_at INTEGER
  );
  CREATE INDEX remarks_lead ON lead_remarks(lead_id);
  CREATE TABLE routes (
    id INTEGER PRIMARY KEY,
    rep_id INTEGER NOT NULL REFERENCES rep_profiles(user_id),
    start TEXT NOT NULL, destination TEXT NOT NULL,
    sx REAL NOT NULL, sy REAL NOT NULL, slat REAL NOT NULL, slon REAL NOT NULL,
    dx REAL NOT NULL, dy REAL NOT NULL, dlat REAL NOT NULL, dlon REAL NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ready', 'searching', 'no_leads')),
    created_at INTEGER NOT NULL, ended_at INTEGER
  );
  CREATE UNIQUE INDEX one_current_route ON routes(rep_id) WHERE ended_at IS NULL;
  CREATE TABLE assignments (
    id INTEGER PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    rep_id INTEGER NOT NULL REFERENCES rep_profiles(user_id),
    route_id INTEGER REFERENCES routes(id),
    kind TEXT NOT NULL CHECK (kind IN ('auto', 'manual')),
    status TEXT NOT NULL CHECK (status IN ('active', 'done', 'released')),
    slot INTEGER CHECK (slot BETWEEN 1 AND ${MAX_LEADS}),
    result TEXT CHECK (result IN ('Interested', 'Follow up', 'Not interested')),
    created_at INTEGER NOT NULL, ended_at INTEGER,
    CHECK ((status = 'active') = (slot IS NOT NULL)),
    CHECK ((status = 'done') = (result IS NOT NULL))
  );
  -- One owner per lead, and one lead per slot. With slots 1-${MAX_LEADS} only, the database itself enforces the limit.
  CREATE UNIQUE INDEX one_owner_per_lead ON assignments(lead_id) WHERE status IN ('active', 'done');
  CREATE UNIQUE INDEX one_lead_per_slot ON assignments(rep_id, slot) WHERE status = 'active';
  CREATE TABLE scrape_schedule (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    time TEXT NOT NULL DEFAULT '02:00',
    every_days INTEGER NOT NULL DEFAULT 1 CHECK (every_days BETWEEN 1 AND 30),
    next_run_at INTEGER
  );
  INSERT INTO scrape_schedule (id) VALUES (1);
  CREATE TABLE scrape_runs (
    id INTEGER PRIMARY KEY,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
    added INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL, finished_at INTEGER
  );
  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY, message TEXT NOT NULL, created_at INTEGER NOT NULL, dismissed_at INTEGER
  );
`, `
  -- Profiles, availability and the starter admin password.
  ALTER TABLE rep_profiles ADD COLUMN available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1));
  CREATE TABLE admin_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL DEFAULT '',
    job_title TEXT NOT NULL DEFAULT ''
  );
  INSERT INTO admin_profiles (user_id) SELECT id FROM users WHERE role = 'admin';
  -- 2 = set the starter password at next start, 1 = still using it, 0 = changed by the user
  ALTER TABLE users ADD COLUMN starter_password INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET starter_password = 2 WHERE role = 'admin' AND username = 'admin';
  CREATE TRIGGER unavailable_reps_get_no_leads BEFORE INSERT ON assignments
  WHEN (SELECT available FROM rep_profiles WHERE user_id = NEW.rep_id) = 0
  BEGIN SELECT RAISE(ABORT, 'This representative is not available.'); END;
`, `
  -- Working hours per route, and deleted accounts (the row stays so remarks and results keep an author).
  ALTER TABLE routes ADD COLUMN hours REAL NOT NULL DEFAULT 8 CHECK (hours BETWEEN 1 AND 8);
  ALTER TABLE users ADD COLUMN deleted_at INTEGER;
`]

export function openDb(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  tx(db, () => {
    const { user_version: v } = db.prepare('PRAGMA user_version').get()
    for (let i = v; i < MIGRATIONS.length; i++) db.exec(MIGRATIONS[i])
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`)
  })
  return db
}

// IMMEDIATE takes the write lock first, so two assignments can never read the same free leads.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const r = fn()
    db.exec('COMMIT')
    return r
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// Adds new leads and refreshes known ones. Never touches remarks, priority, assignments or admin edits.
export function importLeads(db, leads) {
  const now = Date.now()
  return tx(db, () => {
    const known = new Map(db.prepare('SELECT source, edited FROM leads').all().map((l) => [l.source, l]))
    const add = db.prepare(`INSERT INTO leads (source, name, location, lat, lon, x, y, opens, closes, phone, email, website, rooms, demand, score, why, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const upd = db.prepare(`UPDATE leads SET lat=?, lon=?, x=?, y=?, opens=?, closes=?, rooms=?, demand=?, score=?, why=?, updated_at=? WHERE source=?`)
    const updText = db.prepare('UPDATE leads SET name=?, location=?, phone=?, email=?, website=? WHERE source=? AND edited=0')
    let added = 0, updated = 0
    for (const l of leads) {
      const why = JSON.stringify(l.why)
      if (known.has(l.source)) {
        upd.run(l.lat, l.lon, l.x, l.y, l.opens, l.closes, l.rooms, l.demand, l.score, why, now, l.source)
        updText.run(l.name, l.location, l.phone, l.email, l.website, l.source)
        updated++
      } else {
        add.run(l.source, l.name, l.location, l.lat, l.lon, l.x, l.y, l.opens, l.closes, l.phone, l.email, l.website, l.rooms, l.demand, l.score, why, now, now)
        added++
      }
    }
    return { added, updated }
  })
}

export function importFirstLeads(db, file) {
  if (db.prepare('SELECT 1 FROM leads LIMIT 1').get()) return
  importLeads(db, JSON.parse(fs.readFileSync(file, 'utf8')).leads)
}
