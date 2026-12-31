#!/usr/bin/env python3
"""Generate compact JS data files from OpenFlights datasets + world map.

Outputs (into ./data):
  airports.js  window.AIRPORTS = [[iata, name, city, country, lat, lon, tz], ...]
  airlines.js  window.AIRLINES = [[iata, name], ...]
  routes.js    window.ROUTES   = [[airlineIata, srcIata, dstIata, equipCode], ...]
  world.js     window.WORLD_PATH = "M..L..Z M..L..Z ..." (equirectangular 360x180)
"""
import csv, json, re, io, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "data")
os.makedirs(OUT, exist_ok=True)

IATA_RE = re.compile(r"^[A-Z0-9]{3}$")
AL_RE = re.compile(r"^[A-Z0-9]{2}$")

def rd(name):
    with open(os.path.join(RAW, name), encoding="utf-8", errors="replace") as f:
        return list(csv.reader(f))

# ---------------- airports ----------------
airports = {}
for row in rd("airports.dat"):
    if len(row) < 14:
        continue
    _id, name, city, country, iata, icao, lat, lon, alt, tzo, dst, tz, atype, src = row[:14]
    if not IATA_RE.match(iata):
        continue
    if atype and "airport" not in atype:
        continue
    try:
        latf, lonf = float(lat), float(lon)
    except ValueError:
        continue
    if iata in airports:
        continue
    name = re.sub(r"\s+International Airport$", " Intl", name)
    name = re.sub(r"\s+Intl\.? Airport$", " Intl", name)
    name = re.sub(r"\s+Airport$", "", name)
    name = re.sub(r"\s+", " ", name).strip()
    if not tz or tz == "\\N":
        tz = "Etc/UTC"
    airports[iata] = [iata, name[:48], city[:32], country[:32], round(latf, 4), round(lonf, 4), tz]

ap_codes = set(airports)

# ---------------- airlines ----------------
airlines = {}
for row in rd("airlines.dat"):
    if len(row) < 8:
        continue
    _id, name, alias, iata, icao, callsign, country, active = row[:8]
    if not AL_RE.match(iata):
        continue
    if active and active[0] not in "AY":
        continue
    if iata in airlines:
        continue
    icao = icao.strip().upper()
    if not re.match(r"^[A-Z0-9]{3}$", icao):
        icao = ""
    airlines[iata] = (name.split("[")[0].strip()[:42], icao)

# ---------------- routes ----------------
EQUIP_MAP = {
    "190": "E190", "216": "A21N", "21N": "A21N", "21L": "A21N", "21S": "A21N",
    "21M": "A21N", "21Q": "A21N", "300": "A300", "310": "A310", "319": "A319",
    "320": "A320", "321": "A321", "32R": "A20N", "32N": "A20N", "20M": "A20N",
    "20N": "A20N", "20E": "A20N", "205": "A20N", "206": "A20N", "330": "A330",
    "332": "A332", "333": "A333", "33B": "A330", "342": "A342", "343": "A343",
    "345": "A345", "346": "A346", "359": "A359", "350": "A359", "380": "A388",
    "388": "A388", "717": "E75", "732": "B732", "733": "B733", "734": "B734",
    "735": "B735", "736": "B736", "737": "B737", "738": "B738", "739": "B739",
    "73G": "B738", "73H": "B738", "73W": "B738", "73L": "B738", "73K": "B739",
    "73J": "B739", "744": "B744", "748": "B748", "752": "B752", "753": "B753",
    "762": "B762", "763": "B763", "76W": "B763", "764": "B763", "772": "B772",
    "77L": "B77L", "77W": "B77W", "773": "B773", "77V": "B772", "788": "B788",
    "789": "B789", "78X": "B789", "E40": "E135", "E50": "E145", "E70": "E170",
    "E75": "E175", "E90": "E190", "E95": "E190", "EJ0": "E190", "EJ1": "E190",
    "E2B": "E190", "CR2": "CR7", "CR7": "CR7", "CR9": "CR9", "CUQ": "CR7",
    "C20": "CR7", "DH4": "DH8", "DH8": "DH8", "DHC": "DH8", "AT7": "AT7",
    "AT4": "AT7", "RJ1": "RJ85", "RJ2": "RJ85", "RJA": "RJ85", "EM7": "E175",
    "SU9": "SU9", "3CR": "CR9", "290": "E175", "75T": "B752", "76Y": "B763",
    "77H": "B77W", "M80": "MD80", "M81": "MD80", "M82": "MD80", "M83": "MD90",
}

routes = []
seen = set()
by_al = {}
for row in rd("routes.dat"):
    if len(row) >= 9:  # variant with airport-id columns after each code
        if row[6] == "Y":  # codeshare, not the operating carrier
            continue
        al, src, dst, stops, equip = row[0], row[2], row[4], row[7], row[8]
    elif len(row) >= 7:
        al, _aid, src, _cs, dst, stops, equip = row[:7]
    else:
        continue
    if not AL_RE.match(al):
        continue
    if src not in ap_codes or dst not in ap_codes or src == dst:
        continue
    if stops and stops != "0":
        continue
    eq = (equip or "").split(" ")[0].strip()
    eq = EQUIP_MAP.get(eq, "")
    key = (al, src, dst)
    if key in seen:
        continue
    seen.add(key)
    by_al.setdefault(al, []).append([al, src, dst, eq])

# Keep airlines that exist with IATA and have a decent network. Do not truncate
# each network: the first 80 rows are often clustered around one hub, which makes
# airlinesBetween() miss other carriers on popular routes.
keep_als = sorted(by_al.keys(), key=lambda a: -len(by_al[a]))
kept = 0
for al in keep_als:
    lst = by_al[al]
    if len(lst) < 4 or kept >= 260:
        continue
    routes.extend(lst)
    kept += 1

# ---------------- world map ----------------
with open(os.path.join(RAW, "world.geo.json"), encoding="utf-8") as f:
    geo = json.load(f)

def proj(lon, lat):
    return (lon + 180.0, 90.0 - lat)

parts = []
for feat in geo["features"]:
    geom = feat.get("geometry") or {}
    gtype, polys = geom.get("type"), geom.get("coordinates", [])
    if gtype == "Polygon":
        polys = [polys]
    for poly in polys:
        for ring in poly:
            if len(ring) < 4:
                continue
            # crude decimation: keep every nth point for dense rings
            n = max(1, len(ring) // 90)
            pts = ring[::n]
            if pts[-1] != ring[-1]:
                pts.append(ring[-1])
            d = "M" + "L".join("%.1f %.1f" % proj(p[0], p[1]) for p in pts) + "Z"
            parts.append(d)
world_path = "".join(parts)

def write_js(fname, varname, payload):
    with open(os.path.join(OUT, fname), "w", encoding="utf-8") as f:
        if isinstance(payload, str):
            f.write("window.%s=%s;\n" % (varname, json.dumps(payload)))
        else:
            f.write("window.%s=" % varname)
            json.dump(payload, f, separators=(",", ":"), ensure_ascii=True)
            f.write(";\n")

write_js("airports.js", "AIRPORTS", [airports[c] for c in sorted(airports)])
write_js("airlines.js", "AIRLINES", [[a, airlines[a][0], airlines[a][1]] for a in sorted(airlines)])
write_js("routes.js", "ROUTES", routes)
write_js("world.js", "WORLD_PATH", world_path)

print("airports:", len(airports))
print("airlines:", len(airlines))
print("routes:", len(routes), "airlines kept:", kept)
print("world path KB:", round(len(world_path) / 1024, 1))
for f in sorted(os.listdir(OUT)):
    print(f, round(os.path.getsize(os.path.join(OUT, f)) / 1024, 1), "KB")
