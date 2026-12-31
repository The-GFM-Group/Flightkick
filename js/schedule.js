/* Flightkick — optional dated flight schedules.
 *
 * The local server proxies FlightAware schedule data through the public Wondel
 * MCP relay (GET api/schedule/route and api/schedule/flight). No key is stored
 * in the app. There are no offline example flights: when the relay is
 * unreachable the lookup fails honestly and nothing is listed. Only the
 * route/flight number and date ever leave the machine. */
(function () {
  const S = (window.Schedule = {});

  let _iataCache = null;
  function iataForIcao(code) {
    if (!_iataCache) {
      _iataCache = {};
      const airlines = (window.DBA && DBA.airlineIcao) || {};
      for (const iata in airlines) _iataCache[airlines[iata]] = iata;
    }
    return _iataCache[code] || "";
  }

  // "BA207" → {airline:"BA", num:"207"}. ICAO idents ("BAW207") are mapped back
  // to their IATA code; nothing is guessed from the first two letters.
  S.parseIdent = function (raw) {
    const value = String(raw || "").toUpperCase().replace(/\s+/g, "");
    let m = value.match(/^([A-Z0-9]{2})([0-9][0-9A-Z]{0,3})$/);
    if (m) return { airline: m[1], num: m[2] };
    m = value.match(/^([A-Z]{3})([0-9][0-9A-Z]{0,3})$/);
    if (m) {
      const airline = iataForIcao(m[1]);
      if (airline) return { airline, num: m[2], callsign: m[1] + m[2] };
    }
    return null;
  };

  function parsePair(iata, icao) {
    // Prefer an explicit IATA identifier (BA207); only then the ICAO ident
    // (BAW207) mapped through the airline table.
    return S.parseIdent(iata) || S.parseIdent(icao) || null;
  }

  function iso(value) {
    const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
  }
  function isoDate(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // Tracker rows carry airport-local wall times without a UTC offset. Anchor
  // them to the airport's IANA zone so the engine and the user's clock agree
  // on one absolute instant.
  function parseLocal(value, airport) {
    const raw = String(value || "");
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/);
    if (!m) return null;
    if (m[6]) {
      const ms = Date.parse(raw.replace(" ", "T"));
      return Number.isFinite(ms) ? new Date(ms) : null;
    }
    const zone = airport && airport.tz;
    if (zone) {
      const z = Geo.zonedToInstant(zone, +m[1], +m[2], +m[3], +m[4], +m[5]);
      if (z) return z;
    }
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00`);
    return isNaN(d) ? null : d;
  }

  function rowToFlight(row, source) {
    const identity = parsePair(row.ident_iata, row.ident_icao || row.ident);
    if (!identity) return null;
    const apO = DBA.airport(row.origin), apD = DBA.airport(row.destination);
    const date = iso(row.scheduled_out);
    if (!date) return null;
    const dep = parseLocal(row.scheduled_out, apO);
    if (!dep) return null;
    let arr = parseLocal(row.scheduled_in, apD);
    if (arr && arr <= dep) arr = new Date(arr.getTime() + 24 * 3600e3); // next-day arrival
    const block = arr && arr > dep
      ? Math.max(20, Math.min(1260, Math.round((arr - dep) / 60000)))
      : 150;
    if (!arr) arr = new Date(dep.getTime() + block * 60000);
    const url = String(row.track_url || (source && source.route_url) || "");
    // Real operations: actual times beat estimates beat nothing. These are the
    // tracker's own values — Flightkick never invents delays or gate changes.
    const bestDep = parseLocal(row.actual_out, apO) || parseLocal(row.estimated_out, apO);
    const bestArr = parseLocal(row.actual_in, apD) || parseLocal(row.estimated_in, apD);
    const delayNum = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(-120, Math.min(2880, n)) : null; };
    const code = (v, max) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, max);
    return {
      id: row.ident || `${identity.airline}${identity.num}`,
      airline: identity.airline, num: identity.num,
      from: String(row.origin || "").toUpperCase(), to: String(row.destination || "").toUpperCase(),
      date, depTime: null,
      dep, arr, depEpoch: dep.getTime(), arrEpoch: arr.getTime(), blockMin: block,
      depEpochEst: bestDep ? bestDep.getTime() : null,
      arrEpochEst: bestArr ? bestArr.getTime() : null,
      depDelayMin: delayNum(row.departure_delay), arrDelayMin: delayNum(row.arrival_delay),
      realGateO: code(row.gate_origin, 6), realGateD: code(row.gate_destination, 6),
      realTermO: code(row.terminal_origin, 4), realTermD: code(row.terminal_destination, 4),
      realReg: String(row.registration || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12),
      diverted: row.diverted === true,
      opsActual: !!(row.actual_out || row.actual_in),
      callsign: String(row.ident || "").toUpperCase().replace(/[^A-Z0-9]/g, ""),
      equip: String(row.aircraft_type || "").toUpperCase(),
      scheduleSource: "flightaware",
      scheduleLabel: `FlightAware · ${row.status || "scheduled"}`,
      scheduleUrl: /^https?:\/\//i.test(url) ? url : "",
      scheduleRelay: (source && source.relay) || "Wondel (unofficial relay)",
      scheduleFetchedAt: (source && source.fetchedAt) || "",
      scheduleStatus: String(row.status || "Scheduled"),
      cancelled: row.cancelled === true,
      simulated: false,
    };
  }

  async function getJson(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(path, { cache: "no-store", signal: controller.signal });
      if (response.status === 404) {
        const error = new Error("Dated schedules need python server.py running alongside the app.");
        error.unavailable = true;
        throw error;
      }
      const j = await response.json().catch(() => null);
      if (!response.ok) throw new Error((j && j.error ? String(j.error) : `Schedule lookup failed (HTTP ${response.status}).`).slice(0, 160));
      return j || {};
    } finally { clearTimeout(timer); }
  }

  function toFlights(payload) {
    const seen = new Set();
    return (payload.flights || []).map((row) => rowToFlight(row, payload)).filter((f) => {
      if (!f) return false;
      const key = `${f.airline}${f.num}|${f.from}|${f.to}|${f.depEpoch}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort((a, b) => a.depEpoch - b.depEpoch);
  }

  // Keep only flights departing on the requested date at the ORIGIN airport's
  // local calendar day (the server filters zones it knows; this is the net).
  // dayKeyInZone compares "YYYY-MM-DD" directly — an earlier version misused
  // the "* next day" marker from dayDelta, which dropped every flight.
  function filterLocalDate(list, from, date) {
    const apO = DBA.airport(from);
    const tz = apO && apO.tz;
    if (!tz || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return list;
    return list.filter((f) => {
      if (!Number.isFinite(f.depEpoch)) return true;
      try { return Geo.dayKeyInZone(new Date(f.depEpoch), tz) === date; }
      catch (e) { return true; }
    });
  }

  function ok(payload, list) {
    return {
      ok: true, flights: list, source: "flightaware",
      relay: payload.relay || "Wondel (unofficial relay)",
      fetchedAt: payload.fetchedAt || "", routeUrl: payload.route_url || "",
    };
  }
  function fail(error) {
    return { ok: false, error: error && error.message ? String(error.message).slice(0, 160) : "Schedule lookup failed." };
  }

  S.route = function (from, to, date) {
    if (!from || !to || from === to) return Promise.resolve({ ok: false, error: "Choose two different airports.", noFallback: true });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return Promise.resolve({ ok: false, error: "Choose a valid date.", noFallback: true });
    return getJson(`api/schedule/route?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&date=${date}`)
      .then((j) => ok(j, filterLocalDate(toFlights(j), from, date)))
      .catch(fail);
  };

  S.flight = function (ident, date) {
    const parsed = S.parseIdent(ident);
    if (!parsed) return Promise.resolve({ ok: false, error: "Enter the airline code and number together, such as BA207.", noFallback: true });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return Promise.resolve({ ok: false, error: "Choose a valid date.", noFallback: true });
    const code = String(ident).toUpperCase().replace(/[^A-Z0-9]/g, "");
    return getJson(`api/schedule/flight?ident=${encodeURIComponent(code)}&date=${date}`)
      .then((j) => {
        let list = filterLocalDate(toFlights(j), (j.flights && j.flights[0] && j.flights[0].origin) || "", date);
        const matching = list.filter((f) => f.airline === parsed.airline && String(f.num).toUpperCase() === String(parsed.num).toUpperCase());
        if (matching.length) list = matching;
        return ok(j, list);
      })
      .catch(fail);
  };
})();
