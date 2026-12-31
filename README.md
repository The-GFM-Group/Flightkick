# ✈️ Flightkick — an offline-first flight tracker by Melior Industries

Flightkick is a self-contained, offline-first flight tracker by
Melior Industries, in the spirit of
[Flighty](https://flighty.com): flight timelines, connection protection, an
animated great-circle map, seat maps, a flight passport, and local import/export.
Trip data stays in `localStorage`; there is no account and no analytics.

Flightkick also supports optional real data through `server.py`:

- **ADS-B positions and routes** from adsb.lol and adsbdb.com, fetched only for
  flights you are viewing.
- **Dated schedules, delays and gates** from FlightAware through the public Wondel
  MCP relay. When the tracker publishes estimated/actual times, delays, gates,
  terminals or registration, they drive the timeline everywhere. This schedule
  integration is experimental and is **not an official keyless API**; see the
  limitation below.

Without the local server, Flightkick still opens from `file://`. Flights you add
need a real dated schedule lookup, so with no server there is simply nothing to
add — Flightkick never seeds or falls back to invented flights.

## Run it

```bash
# Option A — open index.html directly; saved trips keep working without a server.

# Option B — local/LAN server (recommended for PWA and live/schedule data):
python server.py            # → http://localhost:8420 (+ LAN URL for your phone)
```

### On an iPhone / iPad

1. Run `python server.py` on your computer and open the printed **LAN URL** in
   Safari on the same Wi-Fi.
2. Tap **Share → Add to Home Screen**. Flightkick launches full-screen like a
   native app and works offline from then on.

> iOS supports home-screen install over plain HTTP; system notifications require
> the installed app and permission. Chrome/Android service-worker support needs
> HTTPS, but the app itself still works over the local server.

---

## What you get

| Area | Details |
| --- | --- |
| **Add flights** | Choose **By route** or **By flight number**. Route mode asks for origin, destination, and date, then lists dated operating-flight options when the schedule relay returns them. Flight-number mode accepts one identifier such as `BA207` or `BAW207` plus a date. There are no separate airline chips or Airline input and no manual departure-time field. |
| **No fake flights** | If a dated lookup fails or the relay is unreachable, nothing is added and no fake plane is drawn. The message says so — Flightkick only ever lists real scheduled flights you chose. |
| **Delay-aware everything** | Real scheduled, estimated and actual times, published delays, gates and terminals from the tracker flow into cards, hero counts, the timeline and notifications. Today's tracker flights are refreshed in the background so a delay change moves the whole day automatically. |
| **Flight Passport** | Journal of completed flights: distance, hours, airports, countries, airline leaderboard, longest flight, and an exportable passport card (PNG). |
| **Inbound aircraft** | Every flight shows the prior leg, its delay, ground time versus planned turnaround, and tight/late warnings when available. |
| **Flight status** | A deterministic state machine: check-in → gate opens → boarding → pushback → airborne → landing → taxi → arrived. Tracker schedules supply the times and delays; gates and other fields the tracker does not publish are deterministic on-device placeholders clearly labeled `(est.)`. Tracker schedules never get invented delays or cancellations. |
| **Multi-airport correctness** | Times are shown in each airport's local IANA time zone with DST handling; `*` marks a genuine later local arrival date. Great-circle rendering is antimeridian-safe. |
| **Connections** | Consecutive legs auto-chain into itineraries with minimum-connection-time math (35 min domestic / 75 min international) and **Tight / Risky / Missed** warnings. |
| **Live map** | Built-in SVG world geometry, flown versus remaining arc, animated plane marker, and heading — no tile server. Tap any map to open it fullscreen. |
| **📡 Live aircraft (optional)** | Real positions, registration, altitude, speed, heading, and route overlays via adsb.lol/adsbdb.com when available. A real fix without a usable ETA shows `—` / `ETA unavailable`, not `NaN`. Needs `python server.py`. |
| **Seat maps** | Generated per aircraft family (A320/A321/B737/B77W/B787/A350/A380/Embraer/CRJ…), first and economy layouts, exit rows, and persisted seat selection. |
| **Alerts** | Boarding, delay, departure/landing, and mis-connection events in-app, with unread badges and browser/system notifications while permitted. |
| **Travelers & sharing** | Traveler groups per flight; shared snapshots sanitize booking refs, seats, notes, and traveler names. |
| **Import / export** | Export JSON, CSV, calendar (.ics), or itinerary text. Flightkick JSON import retains validated tracker metadata; CSV imports use the older explicitly simulated representation. Duplicate detection is shown before import. |
| **Custom airports** | Add airfields missing from the database (code, coordinates, time zone); they join search immediately. |
| **Change history** | Edits are logged locally with before → after values. Changing a saved flight's identity, route, or date clears its old tracker schedule so a new dated selection is required. |
| **Time Machine** | Slider in Settings simulates time ±(48 h → +96 h) to inspect a flight's whole day. |
| **Your data** | Everything is in `localStorage`: export/import JSON or wipe everything. Dark/light/auto theme and 12/24-hour clock. |

## Data sources (what is real, what is simulated)

Also see **Settings → Data sources & credits** in the app.

| Data | Source | Terms / behavior |
| --- | --- | --- |
| Live aircraft positions, altitude, speed, registration | [adsb.lol](https://www.adsb.lol) — community ADS-B receiver network | Free non-commercial use with attribution; fetched only for flights you view, through the local proxy |
| Actual tracked-aircraft route | [adsbdb.com](https://www.adsbdb.com) — open aviation data API | Free keyless API with attribution; mismatches are reported when the saved route differs |
| Dated schedules, delays, estimated times, gates | FlightAware schedule data through **Wondel (unofficial relay)** | Experimental personal-use/testing/research/demo integration; attribution is shown. See the production limitation below |
| Airport and airline reference | [OpenFlights](https://openflights.org) open dataset | ODC-By 1.0; generated route data contains 47,735 operating routes across 260 retained airlines, excluding codeshares |
| World map geometry | Natural Earth via [world.geo.json](https://github.com/johan/world.geo.json) | Public domain |
| Desks, carousels, boarding windows, and gates/registration the tracker omits | **Deterministic on-device placeholders** | Clearly labeled `(est.)` in the UI; Flightkick does not pretend these are live operational feeds |

### Schedule integration limitation

No official keyless US-and-international dated schedule source has been fully
verified for this app. FlightAware AeroAPI and AeroDataBox are key-gated; other
probes did not provide a suitable general-purpose keyless source. The current
Wondel MCP relay is an unofficial third-party wrapper, and its legal notice limits
use to personal use, testing, research, and demonstration. It prohibits bulk
database rebuilding, public redistribution, resale, model-training datasets, and
marketing use. **Do not rely on this integration in production until a permitted
or official schedule source is established.**

## How “live” works without a network

Saved trips keep working with no network at all:

- The last tracker schedule (times, delays, gates, registration) is stored with
  the trip and renders offline; the background refresh simply does not run.
- For the rare legacy flight without a dated tracker schedule, a deterministic
  simulation fills the gap: `seed = hash(airline + flight number + route + date)`
  drives the schedule slot, aircraft, registration, gates, check-in desk,
  carousel, delay minutes, and irregularity. The same flight resolves to the
  same plan on every device and reload; state advances with the wall clock.
- Block time is derived from real great-circle distance and an aircraft cruise
  speed. In-flight maps only ever show a real adsb.lol fix — never an
  interpolated guess.
- Tracker results are filtered by the departure airport's local calendar date;
  codeshares are removed in favor of operating flight identifiers where the relay
  provides them.

## Verified on 2026-12-31

- Renamed to **Flightkick** (accent orange, `localStorage` key migrated from
  `airy.v1`), timeline rows now driven by real estimated times and delays,
  fullscreen maps, exit-row markers moved right.
- `node tools/test_core.js` and the `tools/test_ui.js` smoke test pass.
- Earlier (2026-12-30): a real `UAL1205` position and registration rendered with
  adsb.lol attribution; `ETA unavailable` shown when no ETA was usable.
- The Wondel schedule relay remains experimental and is not production-safe;
  an official or otherwise permitted schedule source is still needed.

## Project layout

```
index.html              app shell (classic scripts → works on file://)
css/app.css             responsive iOS-style design system (light/dark, safe areas)
js/util.js              DOM builder, seeded RNG, time formatting
js/geo.js               haversine, great-circle math, IANA time zones, date markers
js/data.js              airport/airline/route indexes and fuzzy search
js/engine.js            operations plan: real tracker ops first, deterministic sim fallback
js/journal.js           passport stats, CSV/ICS/text import-export, sanitized shares
js/store.js             localStorage persistence, validated JSON metadata, change history
js/schedule.js          dated tracker client, normalization, local-date filtering
js/seatmap.js           per-aircraft cabin generator
js/mapview.js           SVG world map + arcs + plane marker
js/live.js              optional live positions, operations refresh sweep, overlays
js/notify.js            event detection and Web Notifications
js/app.js               router, views, Add Flight modes, sheets, JSON import preview
server.py               LAN server + adsb.lol/adsbdb and experimental schedule proxies
data/*.js               generated reference data (see below)
tools/generate_data.py  rebuilds data/ from OpenFlights + world GeoJSON in ./raw
tools/test_core.js      headless core regression suite
tools/test_ui.js        jsdom UI smoke test
icons/, manifest.webmanifest, sw.js   PWA / iOS home-screen install (cache flightkick-v1.1.0)
```

## Data & regeneration

Reference data is generated from [OpenFlights](https://openflights.org) (ODbL) and
[johan/world.geo.json](https://github.com/johan/world.geo.json) (public domain):
6,072 airports with IANA time zones and generated point-to-point routes excluding
codeshares.

```bash
python tools/generate_data.py   # reads ./raw/*.dat, writes ./data/*.js
node tools/test_core.js         # core regression suite (ALL PASS)

# UI smoke test (jsdom is a development-only dependency):
npm install --no-save jsdom
node tools/test_ui.js           # UI SMOKE: ALL PASS
```

## Privacy

Trip data remains in `localStorage` unless you export it yourself. The app makes
no analytics requests. With the local server, optional live-position, live-route,
and dated-schedule features make outbound requests through that proxy; without
those features or when running from `file://`, the app makes no live-data calls.

*Flightkick · built by Melior Industries.*
