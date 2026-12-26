# Lead profiling and route optimisation: Kathmandu hotels

Plans one sales rep's day: which hotels to visit, in what order, and for how long.

## Open it
Double-click `DEMO.html` (in the ZIP) or `web/dist/index.html`. Nothing to install. Only the street map background needs internet.

## Run the login version (admin and sales reps)
Needs Node 22.13 or newer. There is nothing to install. From this folder:
```
npm start        # creates the database on first run, then open http://127.0.0.1:3000
npm test         # server tests: access rules, 8-lead limit, race conditions
```
- The starter admin login is in `server/seed.example.json`. Change its password from the Profile page before real use.
- Sales reps create their own accounts on the login page. Sign-up can never create an admin.
- An admin can delete reps. Their unfinished leads become free; remarks and results stay under "Deleted user". The admin account cannot be deleted.
- An unavailable rep keeps current leads but gets no new ones.
- "Scrape now" and scheduled scraping also need Python with `pip install -r scraper/requirements.txt`.
- The database is `data/app.db`. Settings: `PORT`, `HOST`, `DB_FILE`, `PYTHON`, and `HTTPS=1` when served over HTTPS.

How leads are given out: a lead qualifies if it is within 1 km of the straight line from start to destination.
Qualifying leads are taken by High priority first, then score, then closeness, up to 8.
The rep also enters working hours (1 to 8, from 09:00). Each visit takes 20 minutes, the calculus result, and a lead is
added only if the whole day, with driving and waiting, still fits those hours.
The rep's map draws real roads from the public OSRM server when it is online, and straight lines when it is not. Planned times use the brief's grid rule.
Database rules allow one owner per lead and eight slots per rep, and each assignment runs in one locked transaction.

## Rebuild it
```
pip install -r scraper/requirements.txt
python scraper/scrape.py        # collects hotels (needs internet, about 35 s)
python scraper/places.py        # neighbourhood names (only needed once)
python scraper/build_leads.py   # cleans, removes repeats, scores
python scraper/road_distances.py  # saves real road distances (needs internet)
cd web
npm install
npm test
npm run compare                 # numbers used in the comparison page
npm run dev                     # or: npm run build
```

## How it works
1. **Scrape:** `scraper/scrape.py` gets hotels from OpenStreetMap, then reads their own websites where robots.txt allows it.
2. **Score:** `scraper/build_leads.py` applies the brief's points. Each point keeps its evidence. No evidence, no points.
3. **Visit length:** V'(t) = 900/(t+12)^2 - 1 = 0 gives t = 18. Of the allowed lengths, 20 minutes is best (V = 26.875).
4. **Route:** `web/src/lib/solver.js`. Up to 6 stops: branch and bound, an exact search. Longer days: a shortcut (remove some stops, reinsert better ones, repeat). We check it against the exact search on the morning case.
5. **Delays:** for hotels, the planner keeps more and more time in hand until at least 80% of 1,000 simulated days work, or it runs out of options.
6. **During the day:** log each visit's result, skip a hotel or change the traffic. The rest of the day replans and finished visits stay.

## Assumptions
- Demand is 0.5 cases per room per week. This is our estimate, not measured.
- Every hotel needs cleaning products. Hotels that show food service also need packaging.
- Buyers can be met 10:00-16:00 at hotels with 50+ rooms, and 09:00-17:00 at others.
- The depot is an approximate point in Sifal. Change `DEPOT` in `build_leads.py`.
- Hotels use real road distances from OpenStreetMap roads. The sample file uses the brief's grid distance.
- Normal traffic is 5 minutes per km, as in the brief (12 km/h). Busy is 8 km/h and Jam is 5 km/h.
- In the simulation, a drive takes 80% to 200% of the planned time and a visit 15 to 30 minutes.
- Full day means 09:00-17:00 and up to 12 visits, with no lunch break set aside. The Morning option uses the brief's limits (12:00, 5 visits).
