/* Flightkick — optional LIVE layer: real aircraft positions from adsb.lol (free, no key).
 *
 * Opt-in (Settings → Live data). When enabled and served via `python server.py`
 * (which proxies adsb.lol same-origin with a shared cache — the API blocks
 * cross-origin browser calls), Flightkick overlays the REAL position, altitude, speed
 * and heading of the aircraft flying your flight onto the map. Everything else
 * (gates, delays, timelines) stays on-device; if there's no live signal, the
 * deterministic simulation is used exactly as before. Only the callsigns of
 * flights you are actively viewing ever leave your machine. */
(function () {
  const Live = (window.Live = {});

  const CACHE_TTL_MS = 30e3;      // reuse a fetched position for up to 30 s per flight
  const STALE_MS = 120e3;         // older than this → don't draw as live
  const MIN_FETCH_GAP_MS = 8e3;   // per-flight fetch throttle (adsb.lol: 4 req/s globally)

  const cache = new Map();        // flightId -> { at, data, tried }
  let serverOk = null;            // null=unknown, true/false
  let failStreak = 0;
  let lastFetchAt = new Map();    // flightId -> ts (kept as Map via closure var below)
  lastFetchAt = {};

  Live.available = () => serverOk !== false && typeof fetch === "function";
  Live.serverStatus = () => serverOk;

  /* ---------- callsign derivation ---------- */
  // Real broadcasts use ICAO designator + flight number ("BAW207"). Try the manual
  // override first, then plain and zero-padded variants.
  Live.callsigns = function (f) {
    const out = [];
    const push = (c) => { c = String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); if (c && !out.includes(c)) out.push(c); };
    if (f.callsign) push(f.callsign);
    const icao = DBA.airlineIcao && DBA.airlineIcao[f.airline];
    const num = String(f.num || "").replace(/[^0-9A-Z]/g, "");
    if (icao && num) {
      push(icao + num);
      if (/^\d+$/.test(num)) {
        if (num.length === 3) push(icao + "0" + num);       // BAW207 -> BAW0207
        if (num.length === 2) { push(icao + "00" + num); }  // BA79 -> BAW0079
      }
    }
    return out;
  };

  /* ---------- fetch ---------- */
  function proxyUrl(callsign) { return `api/live/callsign/${encodeURIComponent(callsign)}`; }

  async function tryCallsign(cs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(proxyUrl(cs), { signal: ctrl.signal, cache: "no-store" });
      if (res.status === 404) return { miss: true }; // proxy absent (file:// or old server)
      // Parse the body even on non-2xx: our proxy returns {ac:[]} with a 502 when
      // upstream hiccups, and adsb.lol sometimes answers rate-limits with JSON too.
      let j = null;
      try { j = await res.json(); } catch (e) { /* fall through below */ }
      if (!j) throw new Error("HTTP " + res.status);
      if (j.miss && !Array.isArray(j.ac)) return { miss: true };
      const ac = j.ac || j.aircraft || [];
      if (!ac.length) return { miss: false, data: null };
      // pick the freshest aircraft with a usable position
      let best = null;
      for (const a of ac) {
        if (typeof a.lat !== "number" || typeof a.lon !== "number") continue;
        if (!best || (a.seen_pos || 0) < (best.seen_pos || 0)) best = a;
      }
      if (!best) return { miss: false, data: null };
      const altFt = Math.round(parseFloat(best.alt_baro !== undefined && best.alt_baro !== "ground" ? best.alt_baro : (best.alt_geom || 0)) || 0);
      const spdKt = Math.round(parseFloat(best.gs) || 0);
      return { miss: false, data: { lat: best.lat, lon: best.lon, hdg: parseFloat(best.track) || 0, altFt, spdKt, phaseLabel: altFt < 1000 ? "Near the ground" : "Cruising (live)", callsign: cs, reg: best.r || "", type: best.t || "" } };
    } finally { clearTimeout(t); }
  }

  // A trip ID survives edits. Key cached fixes and routes by the identity that
  // produced them so an old callsign cannot leak onto a different date/route.
  function identity(f) {
    return [f.airline, f.num, f.from, f.to, f.date, f.callsign || ""].join("|");
  }

  // Refresh live data for a flight (no-op when disabled/stale/throttled).
  Live.refresh = async function (f) {
    if (!Store.settings.livePositions || !Live.available()) return;
    const nowT = Date.now();
    const key = identity(f);
    const previous = cache.get(f.id);
    if (previous && previous.key !== key) {
      cache.delete(f.id);
      routes.delete(f.id);
    }
    const last = lastFetchAt[f.id] || 0;
    if (nowT - last < MIN_FETCH_GAP_MS) return;
    lastFetchAt[f.id] = nowT;

    const cands = Live.callsigns(f);
    if (!cands.length) { cache.set(f.id, { at: nowT, data: null, key }); return; }
    try {
      for (const cs of cands) {
        const r = await tryCallsign(cs);
        if (identity(f) !== key) return; // flight was edited while the request was in flight
        if (r.miss === true && serverOk !== false && !Store.settings.liveProxyKnown) {
          // 404 on first ever call → no proxy available in this serving mode
          serverOk = false; return;
        }
        if (serverOk === null) serverOk = true;
        if (r.data) {
          cache.set(f.id, { at: nowT, data: r.data, key });
          fetchRoute(f, cs); // fire-and-forget real route enrichment
          return;
        }
      }
      serverOk = serverOk === null ? true : serverOk;
      failStreak = 0;
      cache.set(f.id, { at: nowT, data: null, tried: cands[0] || "", key }); // airborne-less / no signal right now
    } catch (e) {
      failStreak++;
      if (serverOk === null && failStreak >= 2) serverOk = false; // e.g. file:// mode — no proxy reachable
      cache.set(f.id, { at: nowT, data: null, tried: cands[0] || "", err: true, key }); // transient → status shows retry
    }
  };

  // Fresh cached live fix for a flight, or null.
  Live.fix = function (f) {
    const c = cache.get(f.id);
    if (!c || !c.data || c.key !== identity(f)) return null;
    if (Date.now() - c.at > STALE_MS) return null;
    return Object.assign({ ageMs: Date.now() - c.at, real: true }, c.data);
  };

  /* ---------- batch refresh (Live page) ---------- */
  // Refresh every listed flight at once (each uses its own cached callsign
  // lookup). Resolves after all fetches settle; views re-render afterwards.
  Live.refreshFixes = async function (flights) {
    if (!Store.settings.livePositions || !Live.available()) return 0;
    await Promise.all(flights.slice(0, 12).map((f) => Live.refresh(f).catch(() => {})));
    let matched = 0;
    for (const f of flights) if (Live.fix(f)) matched++;
    return matched;
  };

  /* ---------- real flight route (adsbdb.com via proxy) ---------- */
  const routes = new Map();       // flightId -> { at, from, to, originName, destName, airline }

  Live.parseRoute = function (json) {
    const r = json && json.response && json.response.flightroute;
    if (!r || !r.origin || !r.destination) return null;
    const f = String(r.origin.iata_code || "").toUpperCase(), t = String(r.destination.iata_code || "").toUpperCase();
    if (!/^[A-Z0-9]{3}$/.test(f) || !/^[A-Z0-9]{3}$/.test(t)) return null;
    const nm = (o) => [o.municipality, o.name].filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 46);
    return { from: f, to: t, originName: nm(r.origin), destName: nm(r.destination), airline: (r.airline && r.airline.name) || "", iataNum: r.callsign_iata || "" };
  };

  async function fetchRoute(f, callsign) {
    const key = identity(f);
    const prev = routes.get(f.id);
    if (prev && prev.key === key && Date.now() - prev.at < 10 * 60e3) return; // client-side throttle
    try {
      const res = await fetch(`api/live/route/${encodeURIComponent(callsign)}`, { cache: "no-store" });
      if (!res.ok) return;
      const rt = Live.parseRoute(await res.json());
      if (rt) routes.set(f.id, Object.assign({ at: Date.now(), key }, rt));
    } catch (e) { /* optional enrichment */ }
  }

  // Cached real route for a flight (origin/destination the aircraft is actually flying).
  Live.route = function (f) {
    const r = routes.get(f.id);
    if (!r || r.key !== identity(f) || Date.now() - r.at > 30 * 60e3) return null;
    return r;
  };

  // Human-readable status so the UI can say *why* there's no live overlay:
  // tracking | not-airborne (checked, aircraft on ground) | checking | unavailable | off
  Live.status = function (f) {
    if (!Store.settings.livePositions) return { state: "off" };
    if (serverOk === false) return { state: "unavailable" };
    const fix = Live.fix(f);
    if (fix) return { state: "tracking", fix };
    const c = cache.get(f.id);
    if (c && c.key === identity(f)) {
      if (c.err && Date.now() - c.at < 90e3) return { state: "retry", tried: c.tried || "" };
      if (!c.data && Date.now() - c.at < 5 * 60e3) return { state: "not-airborne", tried: c.tried || "" };
    }
    return { state: "checking" };
  };

  // Background sweep: refresh every flight scheduled for today (capped; the
  // per-flight throttle keeps us polite). Lets real airborne aircraft light up
  // without needing to open each detail page first.
  Live.pollToday = function () {
    if (!Store.settings.livePositions || !Live.available()) return;
    const t = Store.now();
    let n = 0;
    for (const f of Store.trips()) {
      if (n >= 8) break;
      try {
        const p = Engine.plan(f);
        if (Geo.dayKeyInZone(p.depSched, p.tzO) !== Geo.dayKeyInZone(t, p.tzO)) continue;
        Live.refresh(f); n++;
      } catch (e) { /* ignore bad rows */ }
    }
  };

  /* ---------- operations sweep: keep today's tracker flights current ----------
   * Re-resolves today's FlightAware flights every ~90 s per flight so real
   * delays, estimated/actual times, gate changes and registration flow into the
   * timeline without re-adding anything. Silent when the proxy is unreachable. */
  const lastOpsAt = {};
  const OPS_GAP_MS = 90e3;
  const OPS_KEYS = ["depEpochEst", "arrEpochEst", "depDelayMin", "arrDelayMin", "realGateO", "realGateD", "realTermO", "realTermD", "realReg", "diverted", "opsActual"];
  Live.onOpsChanged = null; // app.js re-renders when data updates

  async function refreshOpsOne(f) {
    if (!f || f.scheduleSource !== "flightaware" || f.simulated) return false;
    if (typeof Schedule === "undefined" || !Schedule.flight || typeof fetch !== "function") return false;
    const nowT = Date.now();
    if (nowT - (lastOpsAt[f.id] || 0) < OPS_GAP_MS) return false;
    lastOpsAt[f.id] = nowT;
    try {
      const p = Engine.plan(f);
      const date = Geo.dayKeyInZone(p.depSched, p.tzO);
      const res = await Schedule.flight(f.callsign || (f.airline + f.num), date);
      if (!res || !res.ok || !Array.isArray(res.flights)) return false;
      if (!Store.trips().some((t) => t.id === f.id)) return false; // removed meanwhile
      const g = res.flights.find((x) => x.from === f.from && x.to === f.to && Math.abs(x.depEpoch - f.depEpoch) <= 15 * 60e3)
        || res.flights.find((x) => Math.abs(x.depEpoch - f.depEpoch) <= 15 * 60e3);
      if (!g) return false;
      const patch = {};
      for (const k of OPS_KEYS) {
        const a = f[k] == null ? null : f[k], b = g[k] == null ? null : g[k];
        if (a !== b) patch[k] = g[k];
      }
      if (g.scheduleStatus && g.scheduleStatus !== f.scheduleStatus) patch.scheduleStatus = g.scheduleStatus;
      if (g.scheduleLabel && g.scheduleLabel !== f.scheduleLabel) patch.scheduleLabel = g.scheduleLabel;
      if (!Object.keys(patch).length) return false;
      Store.updateTrip(f.id, patch);
      return true;
    } catch (e) { return false; }
  }

  // One flight, throttled — call when opening a detail page.
  Live.refreshOps = function (f) { return refreshOpsOne(f).then((changed) => { if (changed && Live.onOpsChanged) Live.onOpsChanged(); }); };

  // Sweep today's tracker-backed flights (called from the app's background loop).
  Live.opsSweep = async function () {
    const t = Store.now();
    const todays = [];
    for (const f of Store.trips()) {
      if (f.scheduleSource !== "flightaware" || f.simulated) continue;
      try { const p = Engine.plan(f); if (Geo.dayKeyInZone(p.depSched, p.tzO) === Geo.dayKeyInZone(t, p.tzO)) todays.push(f); } catch (e) { /* bad row */ }
    }
    if (!todays.length) return;
    let changed = 0;
    for (const f of todays.slice(0, 8)) { if (await refreshOpsOne(f)) changed++; }
    if (changed && Live.onOpsChanged) Live.onOpsChanged();
  };

  // Overlay a live fix onto an Engine.livePosition result (keeps schedule progress/eta).
  Live.enrich = function (f, simPos) {
    const fix = Live.fix(f);
    if (!fix) return simPos ? Object.assign({ real: false }, simPos) : null;
    const base = simPos || {};
    return Object.assign({}, base, {
      lat: fix.lat, lon: fix.lon, hdg: fix.hdg, altFt: fix.altFt, spdKt: fix.spdKt,
      phaseLabel: fix.phaseLabel, real: true, callsign: fix.callsign, reg: fix.reg, ageMs: fix.ageMs,
    });
  };

  // Should we be polling for this flight right now? Airborne/boarding phases always;
  // any phase counts if the flight is scheduled for today (reality may differ from
  // our deterministic schedule — e.g. a red-eye that's actually airborne right now).
  Live.isWatchPhase = function (flight, now) {
    const t = now || Store.now();
    const st = Engine.stateAt(flight, t);
    if (["boarding", "enroute", "landed-taxi"].includes(st.phase)) return true;
    try { return Geo.dayKeyInZone(st.plan.depSched, st.plan.tzO) === Geo.dayKeyInZone(t, st.plan.tzO); } catch (e) { return false; }
  };

  // Kick a watch loop for one flight; returns stop(). Call from views.
  Live.watch = function (f) {
    let stopped = false;
    const tick = () => { if (!stopped && Live.isWatchPhase(f)) Live.refresh(f); };
    tick();
    const iv = setInterval(tick, 20e3);
    return function stop() { stopped = true; clearInterval(iv); };
  };

  // Watch every flight scheduled for today (used on the Today view).
  Live.watchToday = function () {
    const t = Store.now();
    const todays = [];
    for (const f of Store.trips()) {
      try { const p = Engine.plan(f); if (Geo.dayKeyInZone(p.depSched, p.tzO) === Geo.dayKeyInZone(t, p.tzO)) todays.push(f); } catch (e) {}
    }
    todays.slice(0, 8).forEach((f) => Live.refresh(f));
  };

  Live.resetProbe = function () { serverOk = null; };

  // One-shot check whether the live proxy is reachable (served by server.py).
  Live.probe = async function () {
    if (typeof fetch !== "function") { serverOk = false; return false; }
    try {
      const res = await fetch("api/live/status", { cache: "no-store" });
      serverOk = res.ok;
    } catch (e) { serverOk = false; }
    return serverOk === true;
  };
})();
