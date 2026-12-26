"""Step 3: save real road distances between the depot and every High or Medium hotel.

Uses the public OSRM demo server (OpenStreetMap roads) with a handful of slow requests.
Output: web/src/data/roads.json, so the app never needs the server.
"""
import json, time
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent.parent
URL = "https://router.project-osrm.org/table/v1/driving/"
CHUNK = 50  # the server accepts up to 100 points per request: 50 from + 50 to


def main():
    data = json.loads((ROOT / "web/src/data/hotels.json").read_text(encoding="utf-8"))
    leads = [l for l in data["leads"] if l["score"] >= 4]
    ids = ["DEPOT"] + [l["id"] for l in leads]
    pts = [tuple(data["depot"])] + [(l["lat"], l["lon"]) for l in leads]
    n = len(pts)
    m = [[0] * n for _ in range(n)]  # whole units of 10 metres
    for a in range(0, n, CHUNK):
        for b in range(0, n, CHUNK):
            src, dst = range(a, min(a + CHUNK, n)), range(b, min(b + CHUNK, n))
            coords = ";".join(f"{pts[i][1]},{pts[i][0]}" for i in [*src, *dst])
            r = requests.get(URL + coords, headers={"User-Agent": "hackathon-lead-demo/1.0"}, timeout=40, params={
                "annotations": "distance",
                "sources": ";".join(str(i) for i in range(len(src))),
                "destinations": ";".join(str(len(src) + i) for i in range(len(dst)))})
            r.raise_for_status()
            for i, row in zip(src, r.json()["distances"]):
                for j, d in zip(dst, row):
                    if d is None:
                        raise SystemExit(f"No road found between {ids[i]} and {ids[j]}")
                    m[i][j] = 0 if i == j else round(d / 10)
            time.sleep(1)
    # The server returns the fastest road, not always the shortest. If going past another
    # hotel is shorter, use that. The exact search needs this property to be correct.
    fixed = 0
    for k in range(n):
        for i in range(n):
            for j in range(n):
                if m[i][k] + m[k][j] < m[i][j]:
                    m[i][j] = m[i][k] + m[k][j]
                    fixed += 1
    (ROOT / "web/src/data/roads.json").write_text(json.dumps({"ids": ids, "tenMetres": m}, separators=(",", ":")))
    print(f"{n} points saved, {fixed} entries shortened")


if __name__ == "__main__":
    main()
