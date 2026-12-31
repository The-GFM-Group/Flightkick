/* Headless smoke tests for Flightkick's DOM-free core (run: node tools/test_core.js) */
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
global.window = global;
for (const f of ["data/airports.js", "data/airlines.js", "data/routes.js", "js/util.js", "js/geo.js", "js/data.js", "js/engine.js", "js/journal.js", "js/live.js"]) {
  eval(fs.readFileSync(path.join(root, f), "utf8"));
}

let fails = 0;
function assert(c, m) { if (!c) { console.error("FAIL:", m); fails++; } else console.log("ok -", m); }

const now = new Date();
const key = U.localKey(now);

// data integrity
assert(Object.keys(DBA.airports).length > 5000, "airports loaded: " + Object.keys(DBA.airports).length);
assert(!!DBA.airport("JFK") && !!DBA.airport("LHR"), "known airports exist");
assert(Object.keys(DBA.routesByAirline).length > 100, "route airlines: " + Object.keys(DBA.routesByAirline).length);

// search
assert(DBA.searchAirports("london", 5).map(a => a.iata).includes("LHR"), "search 'london' finds LHR");
assert(DBA.searchAirports("hnd", 3).map(a => a.iata).includes("HND"), "search 'hnd' finds HND");
assert(DBA.searchAirlines("delta", 5).length > 0, "airline search works");

// engine determinism + fields
const f1 = { id: "t1", airline: "BA", num: "207", from: "LHR", to: "JFK", date: key };
const p1a = Engine.plan(f1), p1b = Engine.plan(f1);
assert(p1a.depSched.getTime() === p1b.depSched.getTime(), "plan deterministic");
assert(p1a.equip && p1a.gate && p1a.reg, `equip=${p1a.equip} gate=${p1a.gate} reg=${p1a.reg}`);

// lifecycle phases for a same-day flight
const f2 = { id: "t2", airline: "AA", num: "100", from: "JFK", to: "LAX", date: key };
const p2 = Engine.plan(f2);
const dep = p2.depSched.getTime();
for (const [off, expect] of [[-40 * 60e3, "gate-open"], [-10 * 60e3, "boarding"], [40 * 60e3, "enroute"]]) {
  const st = Engine.stateAt(f2, new Date(dep + off));
  assert(st.phase === expect, `phase at ${off / 6e4}min = ${st.phase}`);
}
// The scheduled block time excludes a deterministic delay. Check arrival after
// the effective gate-arrival time so delayed flights are tested correctly.
const arrivedAt = new Date(p2.gateArrEst.getTime() + 5 * 60e3);
assert(Engine.stateAt(f2, arrivedAt).phase === "arrived", `phase after effective arrival = ${Engine.stateAt(f2, arrivedAt).phase}`);

// live position mid-flight
const mid = Engine.livePosition(f2, new Date(p2.wheelsUpEst.getTime() + (p2.touchdownEst - p2.wheelsUpEst) / 2));
assert(mid && mid.altFt > 15000 && mid.spdKt > 300, `live pos ${mid && mid.altFt}ft ${mid && mid.spdKt}kt`);

// timeline events ordered & complete
const evs = Engine.eventsFor(f2, new Date(dep + 40 * 60e3));
assert(evs.length === 7 && evs[evs.length - 1].id === "bags", "timeline has 7 events ending at bags");

// connection detection (same airline chain same day)
const f3 = { id: "t3", airline: "DL", num: "99", from: "LAX", to: "SEA", date: key };
const p3 = Engine.plan(f3);
// force f3 to depart 2h after f2 arrival by overriding depTime relative — just check function tolerates nulls
const info = Engine.connectionInfo(f2, f3, now);
console.log("connection (may be null):", info ? JSON.stringify({ g: info.groundMin, lvl: info.level }) : "null");

// cancelled flight state
const fc = { id: "tc", airline: "UA", num: "515", from: "SFO", to: "ORD", date: key, cancelled: true };
const stc = Engine.stateAt(fc, new Date(dep));
assert(stc.phase === "cancelled" && stc.chip.cls === "canceled", "cancelled state");

// geo
const dkm = Geo.haversineKm(51.47, 0.45, 40.64, -73.78);
assert(Math.abs(dkm - 5541) < 200, `LHR-JFK ${Math.round(dkm)} km`);
const [mlat] = Geo.pointAlong(51.47, 0.45, 40.64, -73.78, 0.5);
assert(mlat > 50 && mlat < 62, "great-circle midpoint over N Atlantic");

// timezone roundtrip + DST
const tz = "America/New_York"; const [y, m, d2] = key.split("-").map(Number);
const inst = Geo.zonedToInstant(tz, y, m, d2, 18, 0);
assert(Geo.minutesInZone(inst, tz) === 18 * 60, "tz wall-clock roundtrip 18:00");
const jul = Geo.zonedToInstant(tz, 2026, 7, 15, 12, 0), jan = Geo.zonedToInstant(tz, 2026, 1, 15, 12, 0);
assert(jul.getUTCHours() === 16 && jan.getUTCHours() === 17, `DST offsets (jul ${jul.getUTCHours()}Z / jan ${jan.getUTCHours()}Z)`);

// Arrival markers compare airport-local calendar dates, not "today".
const markerDep = new Date("2026-12-31T09:45:00Z"); // 09:45 in London
const sameDayArr = new Date("2026-12-31T19:40:00Z"); // 14:40 in New York
const nextDayArr = new Date("2027-01-01T19:40:00Z"); // 14:40 in New York
assert(Geo.dayDelta(sameDayArr, "America/New_York", markerDep, "Europe/London") === "", "same-local-day arrival has no marker");
assert(Geo.dayDelta(nextDayArr, "America/New_York", markerDep, "Europe/London") === "*", "later-local-day arrival has next-day marker");

// antimeridian crossing detected once for NRT->SFO
let prev = null, breaks = 0;
for (let i = 0; i <= 72; i++) { const [, lo] = Geo.pointAlong(35.5, 140, 37.6, -122.4, i / 72); if (prev !== null && Math.abs(lo - prev) > 180) breaks++; prev = lo; }
assert(breaks === 1, "NRT→SFO crosses antimeridian once");

// flight-number route binding is stable & plausible
const r1 = DBA.routeForFlight("BA", "207"), r2 = DBA.routeForFlight("BA", "207");
assert(r1.src === r2.src && r1.dst === r2.dst, `BA207 binds ${r1.src}→${r1.dst}`);

// clock formats
assert(U.fmtClock(0, true) === "00:00" && U.fmtClock(785, false) === "1:05PM", `fmt 12h = ${U.fmtClock(785, false)}`);

/* ================= journal: passport / import-export / dedupe ================= */
const pastKey = U.localKey(new Date(now.getTime() - 30 * U.DAY));
const hist = [
  { id: "h1", airline: "BA", num: "207", from: "LHR", to: "JFK", date: pastKey },
  { id: "h2", airline: "AA", num: "100", from: "JFK", to: "LAX", date: pastKey },
];
const ps = Journal.passportStats(hist, now);
assert(ps.flights === 2 && ps.km > 5000 && ps.airports.size >= 3 && ps.countries.size >= 2, `passport stats flights=${ps.flights} km=${Math.round(ps.km)} airports=${ps.airports.size} countries=${ps.countries.size}`);
assert(ps.longest && /LHR|JFK/.test(ps.longest.label), "longest flight identified");

// CSV round-trip through export → parse
const csv = Journal.tripsToCSV(hist);
assert(/^airline,num,from,to,date,/.test(csv) && csv.split("\n").length === 3, "CSV header + rows");
const parsed = Journal.parseCSV(csv);
assert(parsed.length === 2 && parsed[0].from === "LHR" && /^\d{4}-\d{2}-\d{2}$/.test(parsed[0].date), `CSV parse back: ${parsed.length} rows`);

// CSV with quoted fields + alternate headers/date format
const csv2 = "Carrier,Flight,Destination,Origin,Date\n\"Delta Air Lines, Inc.\",478,LAX,SEA,12/03/2026\n";
const p2b = Journal.parseCSV(csv2);
assert(p2b.length === 1 && p2b[0].from === "SEA" && p2b[0].to === "LAX" && p2b[0].date === "2026-12-03", `CSV alt headers/date → ${JSON.stringify(p2b[0] || null)}`);

// ICS well-formedness
const ics = Journal.tripsToICS(hist);
assert(/^BEGIN:VCALENDAR/.test(ics) && /DTSTART:\d{8}T\d{6}Z/.test(ics) && (ics.match(/BEGIN:VEVENT/g) || []).length === 2, "ICS events");

// itinerary text mentions both flights
const itxt = Journal.itineraryText(hist);
assert(itxt.includes("BA207") && itxt.includes("AA100"), "itinerary text lists flights");

// duplicate detection key is stable & normalizes case
assert(Journal.dedupeKey({ airline: "ba", num: "207", from: "lhr", to: "jfk", date: pastKey }) === Journal.dedupeKey({ airline: "BA", num: "207", from: "LHR", to: "JFK", date: pastKey }), "dedupe key normalized");
assert(Journal.dedupeKey({ airline: "BA", num: "208", from: "LHR", to: "JFK", date: pastKey }) !== Journal.dedupeKey(hist[0]), "different flight → different key");

// share snapshot must NOT leak booking refs, seats or notes
const priv = { id: "h3", airline: "BA", num: "207", from: "LHR", to: "JFK", date: pastKey, bookingRef: "ABC123", seat: "14A", notes: "top secret", travelerIds: ["x"] };
const snap = Journal.snapshot(priv);
assert(!/ABC123/.test(snap) && !/14A/.test(snap) && !/secret/i.test(snap), "snapshot redacts booking ref, seat & notes");

// custom airport registration + search integration
DBA.registerCustomAirport({ iata: "ZZ9", name: "Test Strip", city: "Nowhere", country: "Testland", lat: 10, lon: 20, tz: "UTC" });
assert(DBA.airport("ZZ9") && DBA.searchAirports("nowhere", 5).some((a) => a.iata === "ZZ9"), "custom airport searchable");
DBA.unregisterCustomAirport("ZZ9");
assert(!DBA.airport("ZZ9"), "custom airport removable");

// inbound aircraft / turnaround model
const inb = Engine.inboundFor(f1);
assert(inb && inb.turnMin > 20 && typeof inb.slackMin === "number", `inbound: ${inb && inb.airline}${inb && inb.num} turn=${inb && inb.turnMin}m slack=${inb && inb.slackMin}m`);
const inb2 = Engine.inboundFor(f1);
assert(inb2.arrEst.getTime() === inb.arrEst.getTime(), "inbound deterministic");

/* ================= imported schedule metadata ================= */
global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
eval(fs.readFileSync(path.join(root, "js/store.js"), "utf8"));
const trackerImport = {
  callsign: "UAL1205", depEpoch: Date.parse("2026-12-30T15:00:00Z"), arrEpoch: Date.parse("2026-12-30T20:22:00Z"),
  equip: "b772", scheduleSource: "flightaware", scheduleLabel: "FlightAware scheduled flight",
  scheduleUrl: "https://www.flightaware.com/live/findflight?origin=SFO&destination=EWR",
  scheduleRelay: "Wondel (unofficial relay)", scheduleFetchedAt: "2026-12-30T15:00:00Z",
  scheduleStatus: "Scheduled", simulated: false,
};
const cleanTracker = Store.cleanScheduleMetadata(trackerImport);
assert(cleanTracker.simulated === false && cleanTracker.scheduleSource === "flightaware" && cleanTracker.depEpoch === trackerImport.depEpoch && cleanTracker.callsign === "UAL1205", "valid tracker metadata survives import cleaning");
assert(cleanTracker.equip === "B772", "imported aircraft type is normalized");
const badTracker = Store.cleanScheduleMetadata(Object.assign({}, trackerImport, { depEpoch: null, arrEpoch: null }));
assert(badTracker.simulated === true && badTracker.scheduleSource === "simulated" && badTracker.callsign === "" && badTracker.depEpoch === null, "incomplete tracker metadata becomes an explicit simulation");
const simulatedImport = Store.cleanScheduleMetadata({ callsign: "UAL1205", depEpoch: trackerImport.depEpoch, arrEpoch: trackerImport.arrEpoch, scheduleSource: "simulated", scheduleLabel: "Simulated schedule after edit", simulated: true });
assert(simulatedImport.simulated === true && simulatedImport.callsign === "UAL1205", "simulated imports retain a manual callsign");
const unsafeTracker = Store.cleanScheduleMetadata(Object.assign({}, trackerImport, { scheduleUrl: "javascript:alert(1)" }));
assert(unsafeTracker.scheduleUrl === "" && unsafeTracker.simulated === false, "unsafe schedule URLs are removed without changing valid times");
Store.resetAll();
Store.importJSON(JSON.stringify({ trips: [trackerImport] }));
const importedTrip = Store.trips()[0];
assert(importedTrip && importedTrip.callsign === "UAL1205" && importedTrip.scheduleSource === "flightaware" && importedTrip.simulated === false, "Store.importJSON round-trips tracker metadata");
Store.resetAll();

/* ================= live layer (pure parts) ================= */
assert(DBA.airlineIcao.BA === "BAW" && DBA.airlineIcao.AA === "AAL", "ICAO designators loaded (BA→BAW, AA→AAL)");
const cs = Live.callsigns({ airline: "BA", num: "207" });
assert(cs[0] === "BAW207" && cs.includes("BAW0207"), `callsign candidates: ${cs.join(",")}`);
assert(Live.callsigns({ airline: "BA", num: "207", callsign: "speedbird 1" })[0] === "SPEEDBIRD1", "manual callsign override first");
assert(Live.callsigns({ airline: "ZZ", num: "99" }).length >= 0, "unknown airline tolerated");

// enrich with no cached fix → simulated passthrough flagged real:false
const sim = { lat: 1, lon: 2, hdg: 3, altFt: 4, spdKt: 5, progress: 0.5 };
const e1 = Live.enrich({ id: "nofix" }, sim);
assert(e1 && e1.real === false && e1.lat === 1, "enrich passes through simulation when no live fix");
assert(Live.enrich({ id: "nofix2" }, null) === null, "enrich(null,null)=null");

// Live.status feedback states (stub Store like the browser provides)
global.Store = { settings: { livePositions: true }, trips: () => [], now: () => new Date() };
const stt1 = Live.status({ id: "never-checked" });
assert(stt1.state === "checking", `status before check = ${stt1.state}`);
global.Store.settings.livePositions = false;
assert(Live.status({ id: "x" }).state === "off", "status off when disabled");
global.Store.settings.livePositions = true;
assert(typeof Live.pollToday === "function" && Live.pollToday() === undefined, "pollToday runs on empty store");

// adsbdb route parsing (real response shape)
const rtJson = { response: { flightroute: { callsign: "BAW23T", callsign_iata: "BA23T", airline: { name: "British Airways" }, origin: { iata_code: "ATL", municipality: "Atlanta", name: "Hartsfield Jackson Atlanta International Airport" }, destination: { iata_code: "LHR", municipality: "London", name: "London Heathrow Airport" } } } };
const rt = Live.parseRoute(rtJson);
assert(rt && rt.from === "ATL" && rt.to === "LHR" && /Atlanta/.test(rt.originName) && rt.airline === "British Airways", `parseRoute → ${rt && rt.from}→${rt && rt.to}`);
assert(Live.parseRoute({ response: { flightroute: null } }) === null, "parseRoute tolerates empty");
assert(Live.parseRoute({ response: { flightroute: { origin: { iata_code: "X" }, destination: {} } } }) === null, "parseRoute rejects bad codes");

console.log(fails ? `\n${fails} FAILURES` : "\nALL PASS");
process.exit(fails ? 1 : 0);
