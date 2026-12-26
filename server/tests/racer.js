// Separate process that confirms a route at an agreed moment. Used by the race test.
import { openDb } from '../db.js'
import { confirmRoute } from '../assign.js'
const [, , file, rep, start, dest, at] = process.argv
const db = openDb(file)
while (Date.now() < Number(at));
confirmRoute(db, Number(rep), start, dest)
