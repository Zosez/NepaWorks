# Lead profiling and route optimisation: Kathmandu hotels

Plans one sales rep's day: which hotels to visit, in what order, and for how long.

## Open it
Double-click `DEMO.html` (in the ZIP) or `web/dist/index.html`. Nothing to install. Only the street map background needs internet.

## Rebuild it
```
pip install -r scraper/requirements.txt
python scraper/scrape.py        # collects hotels (needs internet, about 35 s)
python scraper/build_leads.py   # cleans, removes repeats, scores
cd web
npm install
npm test
npm run dev                     # or: npm run build
```

## How it works
1. **Scrape:** `scraper/scrape.py` gets hotels from OpenStreetMap, then reads their own websites where robots.txt allows it.
2. **Score:** `scraper/build_leads.py` applies the brief's points. Each point keeps its evidence. No evidence, no points.
3. **Visit length:** V'(t) = 900/(t+12)^2 - 1 = 0 gives t = 18. Of the allowed lengths, 20 minutes is best (V = 26.875).
4. **Route:** `web/src/lib/solver.js`. Up to 6 stops: branch and bound, an exact search. Longer days: a shortcut (remove some stops, reinsert better ones, repeat). We check it against the exact search on the morning case.

## Assumptions
- Demand is 0.5 cases per room per week. This is our estimate, not measured.
- Every hotel needs cleaning products. Hotels that show food service also need packaging.
- Buyers can be met 10:00-16:00 at hotels with 50+ rooms, and 09:00-17:00 at others.
- The depot is an approximate point in Sifal. Change `DEPOT` in `build_leads.py`.
- Distance is east-west plus north-south km, at 5 minutes per km, as in the brief. It is not road distance.
- Full day means 09:00-17:00 and up to 12 visits, with no lunch break set aside. The Morning option uses the brief's limits (12:00, 5 visits).
