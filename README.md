# ✈️ Airy — an offline-first flight tracker with optional live data

Airy is a self-contained, offline-first flight tracker in the spirit of
[Flighty](https://flighty.com): flight timelines, connection protection, an
animated great-circle map, seat maps, a flight passport, and local import/export.
Trip data stays in `localStorage`; there is no account and no analytics.

Airy also supports optional real data through `server.py`:

- **ADS-B positions and routes** from adsb.lol and adsbdb.com, fetched only for
  flights you are viewing.
- **Dated schedules** from FlightAware through the public Wondel MCP relay. This
  schedule integration is experimental and is **not an official keyless API**;
  see the limitation below.

Without the local server, Airy still opens from `file://` and uses clearly labeled
on-device simulated schedules and operations.

## Run it

```bash
# Option A — open index.html directly; offline examples work without a server.

# Option B — local/LAN server (recommended for PWA and live/schedule data):
python server.py            # → http://localhost:8420 (+ LAN URL for your phone)
```

### On an iPhone / iPad

1. Run `python server.py` on your computer and open the printed **LAN URL** in
   Safari on the same Wi-Fi.
2. Tap **Share → Add to Home Screen**. Airy launches full-screen like a native app
   and works offline from then on.

> iOS supports home-screen install over plain HTTP; system notifications require
> the installed app and permission. Chrome/Android service-worker support needs
> HTTPS, but the app itself still works over the local server.

---

## What you get

| Area | Details |
| --- | --- |
| **Add flights** | Choose **By route** or **By flight number**. Route mode asks for origin, destination, and date, then lists dated operating-flight options when the schedule relay returns them. Flight-number mode accepts one identifier such as `BA207` or `BAW207` plus a date. There are no separate airline chips or Airline input and no manual departure-time field. |
| **Schedule fallback** | If a dated lookup is unavailable, Airy offers explicitly labeled simulated reference-route/route-guess examples rather than presenting them as tracker results. |
| **Flight Passport** | Journal of completed flights: distance, hours, airports, countries, airline leaderboard, longest flight, and an exportable passport card (PNG). |
| **Inbound aircraft** | Every flight shows the prior leg, its delay, ground time versus planned turnaround, and tight/late warnings when available. |
| **Flight status** | A deterministic state machine: check-in → gate opens → boarding → pushback → airborne → landing → taxi → arrived. Tracker schedules retain their absolute departure/arrival times; gates, registration, boarding details, and other operational fields remain simulated. Tracker schedules do not get invented delays or cancellations. |
| **Multi-airport correctness** | Times are shown in each airport's local IANA time zone with DST handling; `*` marks a genuine later local arrival date. Great-circle rendering is antimeridian-safe. |
| **Connections** | Consecutive legs auto-chain into itineraries with minimum-connection-time math (35 min domestic / 75 min international) and **Tight / Risky / Missed** warnings. |
| **Live map** | Built-in SVG world geometry, flown versus remaining arc, animated plane marker, and heading — no tile server. |
| **📡 Live aircraft (optional)** | Real positions, registration, altitude, speed, heading, and route overlays via adsb.lol/adsbdb.com when available. A real fix without a usable ETA shows `—` / `ETA unavailable`, not `NaN`. Needs `python server.py`. |
| **Seat maps** | Generated per aircraft family (A320/A321/B737/B77W/B787/A350/A380/Embraer/CRJ…), first and economy layouts, exit rows, and persisted seat selection. |
| **Alerts** | Boarding, delay, departure/landing, and mis-connection events in-app, with unread badges and browser/system notifications while permitted. |
| **Travelers & sharing** | Traveler groups per flight; shared snapshots sanitize booking refs, seats, notes, and traveler names. |
| **Import / export** | Export JSON, CSV, calendar (.ics), or itinerary text. Airy JSON import retains validated tracker metadata; CSV imports use the older explicitly simulated representation. Duplicate detection is shown before import. |
| **Custom airports** | Add airfields missing from the database (code, coordinates, time zone); they join search immediately. |
| **Change history** | Edits are logged locally with before → after values. Changing a saved flight's identity, route, or date clears its old tracker schedule so a new dated selection is required. |
| **Time Machine** | Slider in Settings simulates time ±(48 h → +96 h) to inspect a flight's whole day. |
| **Your data** | Everything is in `localStorage`: export/import JSON, load sample trips, or wipe everything. Dark/light/auto theme and 12/24-hour clock. |

## Data sources (what is real, what is simulated)

Also see **Settings → Data sources & credits** in the app.

| Data | Source | Terms / behavior |
| --- | --- | --- |
| Live aircraft positions, altitude, speed, registration | [adsb.lol](https://www.adsb.lol) — community ADS-B receiver network | Free non-commercial use with attribution; fetched only for flights you view, through the local proxy |
| Actual tracked-aircraft route | [adsbdb.com](https://www.adsbdb.com) — open aviation data API | Free keyless API with attribution; mismatches are reported when the saved route differs |
| Dated scheduled flights | FlightAware schedule data through **Wondel (unofficial relay)** | Experimental personal-use/testing/research/demo integration; attribution is shown. See the production limitation below |
| Airport and airline reference | [OpenFlights](https://openflights.org) open dataset | ODC-By 1.0; generated route data contains 47,735 operating routes across 260 retained airlines, excluding codeshares |
| World map geometry | Natural Earth via [world.geo.json](https://github.com/johan/world.geo.json) | Public domain |
| Gates, terminals, desks, carousels, delays, boarding times, registrations | **Simulated on-device** | Clearly labeled in the UI; Airy does not pretend these are live operational feeds |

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

Airy is honest about being offline: it simulates an airline operations feed
deterministically:

- `seed = hash(airline + flight number + route + date)` drives the simulated
  schedule slot, aircraft, registration, gates, check-in desk, carousel, delay
  minutes, and irregularity.
- The same simulated flight resolves to the same plan on every device and reload;
  state advances with the wall clock.
- Block time is derived from real great-circle distance and an aircraft cruise
  speed; in-flight position interpolates along the great circle.
- A valid tracker selection instead uses its `depEpoch`/`arrEpoch` absolute times
  and callsign. The UI labels the schedule as real tracker data but the remaining
  operations as simulated.
- Tracker results are filtered by the departure airport's local calendar date;
  codeshares are removed in favor of operating flight identifiers where the relay
  provides them.

## Verified on 2026-12-30

- `node tools/test_core.js` and the 22-step `tools/test_ui.js` smoke test pass.
  JavaScript syntax checks and `python -m py_compile server.py` also pass.
- Chromium checks at 390×844 showed both Add Flight modes with no horizontal
  overflow. Tracker details had no false next-day marker or `NaN` values.
- Dated route/flight-number lookups returned operating options, and JSON import
  preserved valid tracker metadata while keeping simulated records explicit.
- A real `UAL1205` position and registration rendered with adsb.lol attribution.
  Airy showed `ETA unavailable` when no ETA was usable and warned when adsbdb's
  live route differed from the saved route. A temporary date-edit test cleared
  the old tracker metadata and live overlays; the temporary trip was then removed.
- The Wondel schedule relay remains experimental and is not production-safe;
  an official or otherwise permitted schedule source is still needed.

## Project layout

```
index.html              app shell (classic scripts → works on file://)
css/app.css             responsive iOS-style design system (light/dark, safe areas)
js/util.js              DOM builder, seeded RNG, time formatting
js/geo.js               haversine, great-circle math, IANA time zones, date markers
js/data.js              airport/airline/route indexes and fuzzy search
js/engine.js            deterministic operations simulator and tracker schedule handling
js/journal.js           passport stats, CSV/ICS/text import-export, sanitized shares
js/store.js             localStorage persistence, validated JSON metadata, change history
js/schedule.js          dated tracker client, normalization, local-date filtering, fallbacks
js/seatmap.js           per-aircraft cabin generator
js/mapview.js           SVG world map + arcs + plane marker
js/live.js              optional real aircraft positions/routes and stale-overlay invalidation
js/notify.js            event detection and Web Notifications
js/app.js               router, views, Add Flight modes, sheets, JSON import preview
server.py               LAN server + adsb.lol/adsbdb and experimental schedule proxies
data/*.js               generated reference data (see below)
tools/generate_data.py  rebuilds data/ from OpenFlights + world GeoJSON in ./raw
tools/test_core.js      headless core regression suite
tools/test_ui.js        22-step jsdom UI smoke test
icons/, manifest.webmanifest, sw.js   PWA / iOS home-screen install (cache airy-v1.0.7)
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
