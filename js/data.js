/* Flightkick — reference data index & search (DOM-free) */
(function () {
  const D = (window.DBA = {});

  const AIRPORTS = window.AIRPORTS || [];
  const AIRLINES = window.AIRLINES || [];
  const ROUTES = window.ROUTES || [];

  D.airports = {}; // iata -> {iata,name,city,country,lat,lon,tz}
  AIRPORTS.forEach((a) => {
    D.airports[a[0]] = { iata: a[0], name: a[1], city: a[2], country: a[3], lat: a[4], lon: a[5], tz: a[6] };
  });

  D.airlines = {}; // iata -> name
  D.airlineIcao = {}; // iata -> ICAO designator (for real callsigns, e.g. BA -> BAW)
  AIRLINES.forEach((a) => { D.airlines[a[0]] = a[1]; if (a[2]) D.airlineIcao[a[0]] = a[2]; });

  // routes by airline code
  D.routesByAirline = {};
  ROUTES.forEach((r) => {
    (D.routesByAirline[r[0]] || (D.routesByAirline[r[0]] = [])).push({ al: r[0], src: r[1], dst: r[2], equip: r[3] });
  });

  // route lookup both directions
  D.routeMap = {};
  ROUTES.forEach((r) => { D.routeMap[r[1] + "-" + r[2]] = r; });

  // custom airports (user-defined) merged into the same index & search
  D.registerCustomAirport = function (ap) {
    D.airports[ap.iata] = Object.assign({}, ap, { custom: true });
    const a = D.airports[ap.iata];
    a._k = norm(ap.iata) + "|" + norm(ap.city) + "|" + norm(ap.name) + "|" + norm(ap.country);
  };
  D.unregisterCustomAirport = function (code) { delete D.airports[code]; };

  D.airport = (code) => D.airports[code] || null;
  D.airlineName = (code) => D.airlines[code] || (code ? code : "Unknown carrier");

  /* ---------- airport search ---------- */
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, "");
  AIRPORTS.forEach((a) => {
    const ap = D.airports[a[0]];
    ap._k = norm(a[0]) + "|" + norm(a[2]) + "|" + norm(a[1]) + "|" + norm(a[3]);
  });

  D.searchAirports = function (q, limit) {
    q = norm(q).replace(/\s+/g, "");
    if (!q) return [];
    limit = limit || 8;
    const scored = [];
    for (const code in D.airports) {
      const ap = D.airports[code];
      let s = 0;
      if (code === q.toUpperCase()) s = 1000;
      else if (code.startsWith(q)) s = 800 - 2;
      else if (norm(ap.city).replace(/\s/g, "").startsWith(q)) s = 700 - norm(ap.city).length;
      else if (norm(ap.city).includes(q)) s = 500 - norm(ap.city).indexOf(q);
      else if (norm(ap.name).replace(/\s/g, "").startsWith(q)) s = 420;
      else if (ap._k.includes(q)) s = 300 - ap._k.indexOf(q);
      if (s > 0) scored.push([s, ap]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit).map((x) => x[1]);
  };

  /* ---------- airline search ---------- */
  D.searchAirlines = function (q, limit) {
    q = norm(q);
    if (!q) return [];
    const scored = [];
    for (const code in D.airlines) {
      const name = D.airlines[code];
      let s = 0;
      if (code === q.toUpperCase()) s = 1000;
      else if (norm(name).startsWith(q)) s = 700 - norm(name).indexOf(q);
      else if (norm(name).includes(q)) s = 400 - norm(name).indexOf(q);
      else if (code.toLowerCase().startsWith(q)) s = 650;
      if (s > 0) scored.push([s, { code, name }]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit || 8);
  };

  /* ---------- flight number -> route ---------- */
  // Deterministically bind a flight number to one of the airline's real routes.
  D.routeForFlight = function (alCode, num) {
    const list = D.routesByAirline[alCode];
    if (!list || !list.length) return null;
    let idx = U.hash32(alCode + ":" + String(num)) % list.length;
    // prefer long-haul for famous low numbers (feels right: BA 1, AA 3 etc.)
    const n = parseInt(num, 10);
    if (!isNaN(n) && n <= 30 && list.length > 6) {
      let best = null;
      for (let i = 0; i < 5; i++) {
        const cand = list[(U.hash32(alCode + num + i)) % list.length];
        const d1 = Geo.haversineKm(D.airport(cand.src).lat, D.airport(cand.src).lon, D.airport(cand.dst).lat, D.airport(cand.dst).lon);
        if (!best || d1 > best._d) { cand._d = d1; best = cand; }
      }
      if (best) return best;
    }
    return list[(idx + list.length) % list.length];
  };

  // airlines that operate a direct route between two airports
  D.airlinesBetween = function (src, dst) {
    const out = [];
    const fwd = D.routeMap[src + "-" + dst];
    if (fwd) out.push(fwd[0]);
    for (const al in D.routesByAirline) {
      if (out.includes(al)) continue;
      const lst = D.routesByAirline[al];
      for (let i = 0; i < lst.length; i++) {
        if ((lst[i].src === src && lst[i].dst === dst) || (lst[i].src === dst && lst[i].dst === src)) { out.push(al); break; }
      }
    }
    return out.slice(0, 6);
  };

  D.equipFor = function (alCode, num, src, dst) {
    const r = D.routeMap[src + "-" + dst];
    if (r && r[3]) return r[3];
    const fr = D.routeForFlight(alCode, num);
    if (fr && fr.equip) return fr.equip;
    // distance-based fallback
    const a = D.airport(src), b = D.airport(dst);
    let d = 900;
    if (a && b) d = Geo.haversineKm(a.lat, a.lon, b.lat, b.lon);
    if (d < 650) return U.pick(U.rngFor(alCode + num), ["E175", "CR7", "A319", "A320", "B738"]);
    if (d < 3400) return U.pick(U.rngFor(alCode + num), ["A320", "A321", "B738", "A20N", "B739", "E190"]);
    return U.pick(U.rngFor(alCode + num), ["B77W", "B789", "A359", "A350", "B788", "A333", "B772"]);
  };

  D.cities = function (code) { const a = D.airport(code); return a ? a.city : code; };
})();
