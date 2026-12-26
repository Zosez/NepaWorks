"""Step 2: clean, de-duplicate and score the scraped hotels.

Uses the scoring rules from the brief. No evidence means no points: we never guess a room count.
Output: data/hotel_leads.csv and web/src/data/hotels.json
"""
import argparse, csv, json, math, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEPOT = (27.7120, 85.3414)      # Sifal, Kathmandu (approximate; change to the real depot)
CASES_PER_ROOM = 0.5            # ASSUMPTION: one case of supplies per two rooms per week
BIG_HOTEL = 50                  # ASSUMPTION: from 50 rooms, a purchasing office sets the hours
HOURS_BIG, HOURS_SMALL = ("10:00", "16:00"), ("09:00", "17:00")  # ASSUMPTION: times a buyer can be met


def km(a, b):
    """x/y grid position of b relative to a, in km (east, north)."""
    return (round((b[1] - a[1]) * 111.32 * math.cos(math.radians(a[0])), 1), round((b[0] - a[0]) * 110.57, 1))


def number(v):
    m = re.match(r"\s*(\d+)", str(v or ""))
    return int(m.group(1)) if m and int(m.group(1)) > 0 else None


def room_count(tags, site):
    """Best available evidence first."""
    osm = "OpenStreetMap"
    if number(tags.get("rooms")):
        return number(tags["rooms"]), f"{osm} rooms tag", None
    # Skip counts that describe a sister property outside the valley (for example in Chitwan).
    if site and site.get("rooms") and not re.search(r"national park|chitwan|pokhara", site["rooms"]["text"], re.I):
        return site["rooms"]["value"], f'hotel website: "{site["rooms"]["text"]}"', site["rooms"]["url"]
    if number(tags.get("capacity:rooms:covid19")):
        return number(tags["capacity:rooms:covid19"]), f"{osm} tourism survey", None
    if number(tags.get("capacity:beds:covid19")):
        return max(1, number(tags["capacity:beds:covid19"]) // 2), f"{osm} tourism survey (beds / 2)", None
    return None, "no room count found", None


def name_key(n):
    return re.sub(r"hotel|pvt|ltd|the|kathmandu|[\W_]+", "", n.lower()) or n.lower()


def main():
    # With no options this behaves as before. The server passes its own files.
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, default=ROOT / "data/hotels_raw.json")
    ap.add_argument("--csv", type=Path, default=ROOT / "data/hotel_leads.csv")
    ap.add_argument("--json", type=Path, default=ROOT / "web/src/data/hotels.json")
    args = ap.parse_args()
    raw = json.loads(args.raw.read_text(encoding="utf-8"))
    places_file = ROOT / "data/places.json"
    places = json.loads(places_file.read_text(encoding="utf-8")) if places_file.exists() else []
    rows = []
    for h in sorted(raw["hotels"], key=lambda h: (h["type"], h["id"])):
        t = h["tags"]
        c = h.get("center", h)
        web = t.get("website") or t.get("contact:website") or ""
        site = h.get("site_scrape") or {}
        rooms, rooms_src, rooms_url = room_count(t, site)
        food = site.get("signals", {}).get("restaurant")
        food_tag = next((k for k in ("restaurant", "bar", "cuisine", "breakfast") if t.get(k) not in (None, "no")), None)
        cats = ["Cleaning"] + (["Packaging"] if food or food_tag else [])
        demand = round(rooms * CASES_PER_ROOM) if rooms else 0
        product, dem = 3 * len(cats), 3 if demand >= 30 else 1 if demand >= 10 else 0
        score = product + dem
        why = [{"text": "3 pts Cleaning: every hotel cleans rooms daily (assumption)"}]
        if food:
            why.append({"text": f'3 pts Packaging: serves food, website says "{food["text"]}"', "url": food["url"]})
        elif food_tag:
            why.append({"text": f"3 pts Packaging: serves food or drink (OpenStreetMap {food_tag} tag)"})
        else:
            why.append({"text": "0 pts Packaging: no sign of food service found"})
        why.append({"text": f"{dem} pts demand: " + (f"{rooms} rooms, about {demand} cases a week ({rooms_src})" if rooms else rooms_src), "url": rooms_url})
        x, y = km(DEPOT, (c["lat"], c["lon"]))
        hrs = HOURS_BIG if rooms and rooms >= BIG_HOTEL else HOURS_SMALL
        rows.append({
            "name": t.get("name:en") or t["name"], "hint": "Hotel", "categories": cats, "demand": demand, "rooms": rooms,
            "x": x, "y": y, "lat": round(c["lat"], 6), "lon": round(c["lon"], 6), "opens": hrs[0], "closes": hrs[1],
            "location": min(places, key=lambda p: math.dist((p["lat"] * 110.57, p["lon"] * 98.5), (c["lat"] * 110.57, c["lon"] * 98.5)))["name"] if places else "Kathmandu",
            "score": score, "band": "High" if score >= 7 else "Medium" if score >= 4 else "Low",
            "phone": t.get("phone") or t.get("contact:phone") or t.get("mobile") or "",
            "email": t.get("email") or t.get("contact:email") or next(iter(site.get("emails", [])), ""),
            "website": web if web.startswith("http") or not web else "http://" + web,
            "source": f"https://www.openstreetmap.org/{h['type']}/{h['id']}", "why": why,
        })
    # Same normalised name within 300 m = same site. Keep the lowest ID.
    # Sharing a website is not enough: sister hotels often do.
    kept, removed = [], []
    for i, r in enumerate(rows, 1):
        r["id"] = f"H{i:03d}"
        k = name_key(r["name"])
        twin = next((o for o in kept if o["_k"] == k
                     and math.dist((o["lat"] * 110.57, o["lon"] * 98.5), (r["lat"] * 110.57, r["lon"] * 98.5)) < 0.3), None)
        r["_k"] = k
        r["site"] = twin["site"] if twin else f"S{i:03d}"
        if twin:
            removed.append({"id": r["id"], "keptId": twin["id"], "name": r["name"], "keptName": twin["name"]})
        else:
            kept.append(r)
    cols = ["id", "site", "name", "hint", "categories", "demand", "x", "y", "opens", "closes", "location", "rooms", "score", "band", "lat", "lon", "phone", "email", "website", "source"]
    with open(args.csv, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, cols, extrasaction="ignore")
        w.writeheader()
        for r in kept:
            w.writerow({**r, "categories": "|".join(r["categories"])})
    out = [{k: v for k, v in r.items() if not k.startswith("_")} for r in kept]
    sites = [h.get("site_scrape") for h in raw["hotels"] if h.get("site_scrape")]
    meta = {"scraped_at": raw["scraped_at"], "found": len(rows), "websites_read": len({s["pages"][0] for s in sites if s["pages"]}), "with_rooms": sum(bool(r["rooms"]) for r in kept)}
    args.json.write_text(json.dumps({"meta": meta, "depot": DEPOT, "removed": removed, "leads": out}, ensure_ascii=False), encoding="utf-8")
    bands = {b: sum(r["band"] == b for r in kept) for b in ("High", "Medium", "Low")}
    print(meta, "| kept", len(kept), "| duplicates", len(removed), "|", bands)
    for d in removed:
        print("  dup", d["name"], "->", d["keptName"])


if __name__ == "__main__":
    main()
