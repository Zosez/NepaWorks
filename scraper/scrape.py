"""Step 1: collect real Kathmandu hotels.

Source A: OpenStreetMap through the public Overpass API (ODbL licence).
Source B: each hotel's own website, only where its robots.txt allows it.
Output:   data/hotels_raw.json
"""
import argparse, json, re, sys, time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

OUT = Path(__file__).resolve().parent.parent / "data" / "hotels_raw.json"
UA = "hackathon-lead-demo/1.0"
BBOX = "27.66,85.27,27.76,85.39"  # Kathmandu valley core: south, west, north, east
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
SKIP_HOSTS = ("facebook.", "instagram.", "tripadvisor.", "booking.", "agoda.", "google.", "goo.gl")
MAX_PAGES = 3          # pages per hotel site
WORKERS = 24           # different sites at once; each single site is read one page at a time
TIMEOUT = (5, 8)
MAX_BYTES = 2_000_000

SIGNALS = {
    "restaurant": r"\b(restaurant|dining|cafe|café|coffee shop|bakery|room service)\b",
    "laundry": r"\blaundry\b",
    "events": r"\b(banquet|conference|meeting hall|seminar|wedding)\b",
    "spa_pool": r"\b(spa|swimming pool|sauna|jacuzzi)\b",
}
ROOMS = re.compile(r"\b(\d{1,3})\s+((?:[a-z\-]+,?\s+){0,3}?)(?:guest\s?|hotel\s)?rooms\b", re.I)
BAD_WORDS = re.compile(r"hour|minute|km|metre|meter|sq|year|people|person|star|floor|meeting|other|our|search|family|concierge|service", re.I)
NOT_A_COUNT = re.compile(r"([$€£/.,:\-]|usd|npr|rs\.?|inr)\s*$|(\b\d+\s+){2,}$", re.I)  # prices, 24/7, number pickers


def is_room_count(text, m):
    n = int(m.group(1))
    return (5 <= n <= 400 and not BAD_WORDS.search(m.group(2)) and not NOT_A_COUNT.search(text[max(0, m.start() - 12): m.start()])
            and not re.match(r"\s*(amenit|rate|type|service)", text[m.end(): m.end() + 12], re.I))
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]*[a-z]", re.I)


def fetch_osm(bbox):
    q = f'[out:json][timeout:60];nwr["tourism"="hotel"]["name"]({bbox});out center tags;'
    for url in OVERPASS:
        try:
            r = requests.post(url, data={"data": q}, headers={"User-Agent": UA}, timeout=80)
            r.raise_for_status()
            return r.json()["elements"]
        except Exception as e:
            print("Overpass mirror failed:", url, type(e).__name__)
    sys.exit("No Overpass mirror answered. Keep using the saved data/hotels_raw.json.")


def get(session, url):
    with session.get(url, timeout=TIMEOUT, stream=True) as r:
        r.raise_for_status()
        if "html" not in r.headers.get("content-type", "html"):
            return None, r.url
        body = b""
        for chunk in r.iter_content(65536):
            body += chunk
            if len(body) > MAX_BYTES:
                break
        return body, r.url


def snippet(text, m):
    return " ".join(text[max(0, m.start() - 50): m.end() + 50].split())


def crawl(url):
    """Read a few pages of one hotel website and return evidence with its source URL."""
    out = {"status": "ok", "pages": [], "signals": {}, "rooms": None, "emails": []}
    if not url.startswith("http"):
        url = "http://" + url
    host = urlparse(url).netloc.lower()
    if any(s in host for s in SKIP_HOSTS):
        return {**out, "status": "skipped: social or booking site"}
    s = requests.Session()
    s.headers["User-Agent"] = UA
    robots = RobotFileParser()
    try:
        r = s.get(urljoin(url, "/robots.txt"), timeout=TIMEOUT)
        if r.status_code in (401, 403):
            return {**out, "status": "skipped: robots.txt not readable"}
        robots.parse(r.text.splitlines() if r.ok else [])
    except requests.RequestException as e:
        return {**out, "status": f"failed: {type(e).__name__}"}

    queue, seen, rooms = [url], set(), []
    while queue and len(out["pages"]) < MAX_PAGES:
        u = queue.pop(0)
        if u in seen:
            continue
        seen.add(u)
        if not robots.can_fetch(UA, u):
            if not out["pages"]:
                out["status"] = "skipped: robots.txt disallows"
            continue
        try:
            body, final = get(s, u)
        except requests.RequestException as e:
            if not out["pages"]:
                out["status"] = f"failed: {type(e).__name__}"
            continue
        if not body:
            continue
        soup = BeautifulSoup(body, "html.parser")
        links = [(urljoin(final, a["href"]).split("#")[0], a.get_text(" ", strip=True)) for a in soup.find_all("a", href=True)]
        for t in soup(["script", "style", "noscript"]):
            t.decompose()
        text = soup.get_text(" ", strip=True)
        out["pages"].append(final)
        out["status"] = "ok"
        for key, pat in SIGNALS.items():
            m = re.search(pat, text, re.I)
            if m and key not in out["signals"]:
                out["signals"][key] = {"text": snippet(text, m), "url": final}
        for m in ROOMS.finditer(text):
            if is_room_count(text, m):
                rooms.append({"value": int(m.group(1)), "text": snippet(text, m), "url": final})
        out["emails"] += [e.lower() for e in EMAIL.findall(text)]
        if len(out["pages"]) == 1:
            home = urlparse(final).netloc
            for want in (r"about|overview", r"room|accommodation|dining|restaurant|facilit"):
                for link, label in links:
                    if urlparse(link).netloc == home and link not in seen and link not in queue and re.search(want, link + " " + label, re.I) \
                            and not re.search(r"\.(jpg|png|pdf)$", link, re.I):
                        queue.append(link)
                        break
        time.sleep(0.5)
    if rooms:
        out["rooms"] = max(rooms, key=lambda r: r["value"])
    out["emails"] = sorted(set(out["emails"]))[:3]
    return out


def main():
    # With no options this behaves as before. The server passes its own output file.
    ap = argparse.ArgumentParser()
    ap.add_argument("--bbox", default=BBOX)
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args()
    t0 = time.time()
    hotels = fetch_osm(args.bbox)
    print(f"OpenStreetMap: {len(hotels)} named hotels")
    sites = {}
    for h in hotels:
        w = h["tags"].get("website") or h["tags"].get("contact:website")
        if w:
            sites.setdefault(w.split(";")[0].strip(), None)
    with ThreadPoolExecutor(WORKERS) as pool:
        jobs = {pool.submit(crawl, u): u for u in sites}
        for j in as_completed(jobs):
            try:
                sites[jobs[j]] = j.result()
            except Exception as e:  # one broken site must not stop the run
                sites[jobs[j]] = {"status": f"failed: {type(e).__name__}", "pages": [], "signals": {}, "rooms": None, "emails": []}
    for h in hotels:
        w = h["tags"].get("website") or h["tags"].get("contact:website")
        h["site_scrape"] = sites.get(w.split(";")[0].strip()) if w else None
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"scraped_at": time.strftime("%Y-%m-%d %H:%M"), "bbox": args.bbox, "hotels": hotels}, ensure_ascii=False, indent=1), encoding="utf-8")
    tally = {}
    for v in sites.values():
        k = v["status"]
        tally[k] = tally.get(k, 0) + 1
    print("Websites:", len(sites), tally)
    print("Room counts found on websites:", sum(1 for v in sites.values() if v["rooms"]))
    print(f"Saved {args.out} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
