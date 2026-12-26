"""Saves neighbourhood names from OpenStreetMap, used to give each lead a location. Output: data/places.json"""
import json
import requests
from scrape import BBOX, OVERPASS, UA, OUT

q = f'[out:json][timeout:60];node["place"~"^(neighbourhood|suburb|quarter|village|town)$"]["name"]({BBOX});out tags center;'
for url in OVERPASS:
    try:
        r = requests.post(url, data={"data": q}, headers={"User-Agent": UA}, timeout=80)
        r.raise_for_status()
        break
    except requests.RequestException as e:
        print("Mirror failed:", type(e).__name__)
else:
    raise SystemExit("No Overpass mirror answered.")
places = []
for e in r.json()["elements"]:
    t = e["tags"]
    name = (t.get("name:en") or t["name"]).strip()
    if name.isascii():
        places.append({"name": name, "lat": e["lat"], "lon": e["lon"]})
OUT.with_name("places.json").write_text(json.dumps(places, indent=1), encoding="utf-8")
print(len(places), "places")
