/* Flightkick — local persistence (localStorage), itineraries & notifications */
(function () {
  const S = (window.Store = {});
  const KEY = "flightkick.v1";
  const LEGACY_KEY = "airy.v1"; // pre-rename storage, migrated on first load
  const MIN = 60e3;

  const defaults = () => ({
    trips: [],            // flight records
    notes: [],            // notification log [{id,tripId,key,type,title,body,ts,read}]
    travelers: [],        // [{id,name,color}] — travel companions for grouping/sharing
    customAirports: [],   // user-defined airports merged into the reference index
    settings: {
      theme: "auto",      // auto | light | dark
      clock24: false,
      notifications: true,
      livePositions: true, // optional real aircraft positions via adsb.lol (needs server.py)
      timeOffsetMs: 0,    // Time Machine
      onboarded: false,
    },
    seenKeys: [],         // fired notification event keys
  });

  let db = load();
  function load() {
    try {
      let raw = localStorage.getItem(KEY);
      if (!raw) {
        // Flightkick was called Airy — carry the existing data over, once.
        raw = localStorage.getItem(LEGACY_KEY);
        if (raw) { localStorage.setItem(KEY, raw); localStorage.removeItem(LEGACY_KEY); }
      }
      if (raw) {
        const d = JSON.parse(raw);
        const base = defaults();
        d.settings = Object.assign(base.settings, d.settings || {});
        if (!Array.isArray(d.notes)) d.notes = [];
        if (!Array.isArray(d.trips)) d.trips = [];
        if (!Array.isArray(d.seenKeys)) d.seenKeys = [];
        if (!Array.isArray(d.travelers)) d.travelers = [];
        if (!Array.isArray(d.customAirports)) d.customAirports = [];
        return d;
      }
    } catch (e) { console.warn("store load failed", e); }
    return defaults();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }
  S.save = save;

  /* ---------- time machine ---------- */
  S.now = () => new Date(Date.now() + (db.settings.timeOffsetMs || 0));
  S.setOffset = (ms) => { db.settings.timeOffsetMs = ms || 0; save(); };

  /* ---------- settings ---------- */
  S.settings = db.settings;
  S.setSetting = (k, v) => { db.settings[k] = v; save(); };

  /* ---------- trips ---------- */
  S.trips = () => db.trips.slice().sort((a, b) => depSort(a) - depSort(b));
  function depSort(f) { try { return Engine.plan(f).depSched.getTime(); } catch (e) { return 0; } }

  S.getTrip = (id) => db.trips.find((t) => t.id === id);
  S.addTrip = (f) => { f.id = f.id || U.uid(); f.createdAt = Date.now(); if (!f.history) f.history = []; db.trips.push(f); save(); return f; };

  // updates with local change history (what changed, when)
  const TRACKED_FIELDS = ["airline", "num", "from", "to", "date", "depTime", "blockMin", "seat", "cancelled", "bookingRef", "notes", "travelerIds", "callsign", "scheduleSource", "depEpoch", "arrEpoch", "simulated"];
  const SCHEDULE_FIELDS = ["callsign", "depEpoch", "arrEpoch", "equip", "scheduleSource", "scheduleLabel", "scheduleUrl", "scheduleRelay", "scheduleFetchedAt", "scheduleStatus", "simulated",
    // real operations data (estimates, delays, gates, registration) — from the tracker only
    "depEpochEst", "arrEpochEst", "depDelayMin", "arrDelayMin", "realGateO", "realGateD", "realTermO", "realTermD", "realReg", "diverted", "opsActual"];

  // JSON backups are user-provided data. Keep valid tracker metadata, but never
  // let missing/invalid absolute times or an unsafe URL masquerade as a real
  // schedule. Simulated records may retain a manually entered callsign.
  S.cleanScheduleMetadata = function (t) {
    if (!t || typeof t !== "object") return {};
    if (!SCHEDULE_FIELDS.some((k) => Object.prototype.hasOwnProperty.call(t, k))) return {};
    const text = (value, max) => String(value == null ? "" : value).trim().slice(0, max);
    const callsign = text(t.callsign, 20).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
    const equip = text(t.equip, 20).toUpperCase();
    const url = text(t.scheduleUrl, 500);
    const safeUrl = /^https?:\/\/[^\s]+$/i.test(url) ? url : "";
    const number = (value) => {
      if (value == null || value === "") return NaN;
      const n = Number(value);
      return Number.isFinite(n) ? n : NaN;
    };
    const dep = number(t.depEpoch), arr = number(t.arrEpoch);
    const validTimes = Number.isFinite(dep) && Number.isFinite(arr) && dep > 0 && arr > dep;
    const tracker = String(t.scheduleSource || "").toLowerCase() === "flightaware" && t.simulated !== true;
    const epoch = (value, lo, hi) => { const n = number(value); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
    const tag = (value, max) => text(value, max).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, max);
    const delay = (value) => { const n = number(value); return Number.isFinite(n) ? Math.max(-120, Math.min(2880, Math.round(n))) : null; };
    const out = {
      callsign, depEpoch: validTimes ? dep : null, arrEpoch: validTimes ? arr : null,
      equip, scheduleSource: "simulated", scheduleLabel: text(t.scheduleLabel, 160),
      scheduleUrl: "", scheduleRelay: "", scheduleFetchedAt: "",
      scheduleStatus: text(t.scheduleStatus, 60) || "Simulated", simulated: true,
      depEpochEst: null, arrEpochEst: null, depDelayMin: null, arrDelayMin: null,
      realGateO: "", realGateD: "", realTermO: "", realTermD: "", realReg: "",
      diverted: false, opsActual: false,
    };
    if (tracker && validTimes) {
      out.scheduleSource = "flightaware";
      out.scheduleLabel = out.scheduleLabel || "FlightAware scheduled flight";
      out.scheduleUrl = safeUrl;
      out.scheduleRelay = text(t.scheduleRelay, 120);
      out.scheduleFetchedAt = text(t.scheduleFetchedAt, 60);
      out.scheduleStatus = text(t.scheduleStatus, 60) || "Scheduled";
      out.simulated = false;
      // tracker-supplied operations data, range-checked so junk stays null
      out.depEpochEst = epoch(t.depEpochEst, dep - 6 * 36e5, dep + 7 * 864e5);
      out.arrEpochEst = epoch(t.arrEpochEst, dep, arr + 7 * 864e5);
      out.depDelayMin = delay(t.depDelayMin); out.arrDelayMin = delay(t.arrDelayMin);
      out.realGateO = tag(t.realGateO, 6); out.realGateD = tag(t.realGateD, 6);
      out.realTermO = tag(t.realTermO, 4); out.realTermD = tag(t.realTermD, 4);
      out.realReg = tag(t.realReg, 12);
      out.diverted = t.diverted === true; out.opsActual = t.opsActual === true;
    } else if (tracker) {
      // An incomplete tracker record is not safe to restore as a real schedule.
      out.callsign = "";
      out.scheduleLabel = "Imported schedule — tracker times unavailable";
    } else if (!out.scheduleLabel || /flightaware|tracker scheduled/i.test(out.scheduleLabel)) {
      out.scheduleLabel = "Simulated schedule — imported";
    }
    return out;
  };
  S.updateTrip = function (id, patch) {
    const t = S.getTrip(id); if (!t) return;
    const identityChanged = ["airline", "num", "from", "to", "date"].some((k) => k in patch && JSON.stringify(t[k] ?? "") !== JSON.stringify(patch[k] ?? ""));
    const schedulePatch = SCHEDULE_FIELDS.some((k) => k in patch);
    if (identityChanged && !schedulePatch) {
      // Absolute tracker times belong to the original flight/date. Do not carry
      // them over when the user changes the flight's identity or route.
      patch = Object.assign({}, patch, {
        callsign: "", depEpoch: null, arrEpoch: null, equip: "",
        scheduleSource: "simulated", scheduleLabel: "Simulated schedule after edit",
        scheduleUrl: "", scheduleRelay: "", scheduleFetchedAt: "",
        scheduleStatus: "Simulated", simulated: true,
        depEpochEst: null, arrEpochEst: null, depDelayMin: null, arrDelayMin: null,
        realGateO: "", realGateD: "", realTermO: "", realTermD: "", realReg: "",
        diverted: false, opsActual: false,
      });
    }
    if (!Array.isArray(t.history)) t.history = [];
    for (const k of TRACKED_FIELDS) {
      if (!(k in patch)) continue;
      const a = JSON.stringify(t[k] ?? ""), b = JSON.stringify(patch[k] ?? "");
      if (a !== b) t.history.push({ ts: Date.now(), field: k, from: t[k] ?? "", to: patch[k] ?? "" });
    }
    if (t.history.length > 60) t.history = t.history.slice(-60);
    Object.assign(t, patch); save();
  };
  S.removeTrip = (id) => { db.trips = db.trips.filter((t) => t.id !== id); db.notes = db.notes.filter((n) => n.tripId !== id); save(); };

  /* ---------- travelers (companions / groups) ---------- */
  const TRAV_COLORS = ["#0a6bff", "#ff9500", "#34c759", "#af52de", "#ff3b30", "#5ac8fa", "#ffcc00", "#ff2d55"];
  S.travelers = () => db.travelers.slice();
  S.addTraveler = (name, color) => {
    name = String(name || "").trim().slice(0, 24);
    if (!name) return null;
    const tr = { id: U.uid(), name, color: color || TRAV_COLORS[db.travelers.length % TRAV_COLORS.length] };
    db.travelers.push(tr); save(); return tr;
  };
  S.removeTraveler = (id) => {
    db.travelers = db.travelers.filter((t) => t.id !== id);
    db.trips.forEach((f) => { if (Array.isArray(f.travelerIds)) f.travelerIds = f.travelerIds.filter((x) => x !== id); });
    save();
  };
  S.tripTravelers = (f) => (f.travelerIds || []).map((id) => db.travelers.find((t) => t.id === id)).filter(Boolean);

  /* ---------- custom airports ---------- */
  S.customAirports = () => db.customAirports.slice();
  S.addCustomAirport = function (ap) {
    const code = String(ap.iata || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
    if (!/^[A-Z0-9]{3}$/.test(code)) throw new Error("Airport code must be 3 letters/digits");
    const lat = parseFloat(ap.lat), lon = parseFloat(ap.lon);
    if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("Invalid coordinates");
    if (DBA.airport(code)) throw new Error(`${code} already exists in the airport database`);
    const rec = { iata: code, name: String(ap.name || "").trim().slice(0, 48) || code + " Airfield", city: String(ap.city || "").trim().slice(0, 32) || code, country: String(ap.country || "").trim().slice(0, 32) || "—", lat, lon, tz: ap.tz || Intl.DateTimeFormat().resolvedOptions().timeZone };
    db.customAirports.push(rec); save(); DBA.registerCustomAirport(rec);
    return rec;
  };
  S.removeCustomAirport = function (code) {
    db.customAirports = db.customAirports.filter((a) => a.iata !== code); save(); DBA.unregisterCustomAirport(code);
  };

  /* ---------- itineraries: chain consecutive legs ---------- */
  S.itineraries = function () {
    const flights = S.trips().map((f) => ({ f, plan: Engine.plan(f) }));
    const used = new Set();
    const its = [];
    for (const item of flights) {
      if (used.has(item.f.id)) continue;
      const chain = [item];
      used.add(item.f.id);
      let cur = item;
      // extend forward
      for (;;) {
        const next = flights.find((x) => !used.has(x.f.id) && Engine.connectionInfo(cur.f, x.f, S.now()));
        if (!next) break;
        chain.push(next); used.add(next.f.id); cur = next;
      }
      its.push(chain.map((c) => c.f));
    }
    return its;
  };

  /* ---------- notifications log ---------- */
  S.notesList = () => db.notes.slice().sort((a, b) => b.ts - a.ts);
  S.unreadCount = () => db.notes.filter((n) => !n.read).length;
  S.pushNote = (n) => {
    n.id = U.uid(); n.ts = Date.now(); n.read = false;
    db.notes.unshift(n);
    if (db.notes.length > 200) db.notes.length = 200;
    save(); return n;
  };
  S.markAllRead = () => { db.notes.forEach((n) => (n.read = true)); save(); };
  S.clearNotes = () => { db.notes = []; save(); };

  S.seenHas = (k) => db.seenKeys.includes(k);
  S.seenAdd = function (k) {
    db.seenKeys.push(k);
    if (db.seenKeys.length > 600) db.seenKeys.splice(0, db.seenKeys.length - 600);
    save();
  };

  /* ---------- export / import / reset ---------- */
  S.exportJSON = function () {
    const clean = db.trips.map((t) => {
      const rec = { airline: t.airline, num: t.num, from: t.from, to: t.to, date: t.date, depTime: t.depTime || "", blockMin: t.blockMin || "", seat: t.seat || "", bookingRef: t.bookingRef || "", notes: t.notes || "", cancelled: t.cancelled === true };
      SCHEDULE_FIELDS.forEach((k) => { if (t[k] != null) rec[k] = t[k]; });
      return rec;
    });
    return JSON.stringify({ app: "flightkick", version: 2, exportedAt: new Date().toISOString(), trips: clean }, null, 2);
  };
  S.importJSON = function (text) {
    const d = JSON.parse(text);
    if (!d || !Array.isArray(d.trips)) throw new Error("Not a Flightkick export");
    let imported = 0;
    d.trips.forEach((t) => {
      if (!t || typeof t !== "object") return;
      const rec = Object.assign({}, t);
      SCHEDULE_FIELDS.forEach((k) => delete rec[k]);
      delete rec.id;
      Object.assign(rec, S.cleanScheduleMetadata(t));
      S.addTrip(rec); imported++;
    });
    return imported;
  };
  S.resetAll = function () { db = defaults(); localStorage.removeItem(KEY); save(); };

  /* ---------- demo trips — legacy fictional samples (never seeded again) ---------- */
  S.demoTrips = () => db.trips.filter((t) => t.demo);
  S.clearDemoTrips = function () { const n = db.trips.filter((t) => t.demo).length; db.trips = db.trips.filter((t) => !t.demo); save(); return n; };

  /* ---------- import with duplicate detection (used by preview sheet) ---------- */
  S.existingKeys = () => new Set(db.trips.map(Journal.dedupeKey));
})();
