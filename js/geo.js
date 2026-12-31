/* Flightkick — geo & timezone math (DOM-free) */
(function () {
  const G = (window.Geo = {});
  const R = 6371; // km

  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;

  G.haversineKm = function (lat1, lon1, lat2, lon2) {
    const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  };

  // Great-circle interpolation (slerp on unit sphere)
  G.pointAlong = function (lat1, lon1, lat2, lon2, t) {
    const φ1 = toRad(lat1), λ1 = toRad(lon1), φ2 = toRad(lat2), λ2 = toRad(lon2);
    const ω = Math.acos(Math.min(1, Math.max(-1,
      Math.cos(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1) + Math.sin(φ1) * Math.sin(φ2))));
    if (ω < 1e-9) return [lat1, lon1];
    const A = Math.sin((1 - t) * ω) / Math.sin(ω), B = Math.sin(t * ω) / Math.sin(ω);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    return [toDeg(Math.atan2(z, Math.hypot(x, y))), toDeg(Math.atan2(y, x))];
  };

  G.bearing = function (lat1, lon1, lat2, lon2) {
    const φ1 = toRad(lat1), φ2 = toRad(lat2), Δλ = toRad(lon2 - lon1);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  };

  /* ---- wall-clock <-> instant in IANA time zones ---- */
  // Wall-clock parts of an instant in a zone. Accepts Date or epoch ms and
  // throws a descriptive error on anything else — Intl's raw RangeError
  // ("Invalid time value") used to bubble up through every schedule lookup.
  G.zonedParts = function (date, tz) {
    const d = date instanceof Date ? date : new Date(typeof date === "number" ? date : NaN);
    if (isNaN(d.getTime())) throw new TypeError("zonedParts: not a valid date (" + String(date).slice(0, 40) + ")");
    let fmt;
    try {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      });
    } catch (e) { fmt = new Intl.DateTimeFormat("en-US", { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); }
    const parts = {};
    for (const p of fmt.formatToParts(d)) parts[p.type] = +p.value;
    return parts; // {year, month, day, hour, minute, second}
  };

  // Offset (ms) of zone at a given instant: zoneLocalTime - utcTime
  G.zoneOffsetMs = function (date, tz) {
    const p = G.zonedParts(date, tz);
    const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return asUTC - Math.floor(date.getTime() / 1000) * 1000;
  };

  // Convert wall-clock time in tz -> UTC instant (accurate to the minute, DST-safe via iteration)
  G.zonedToInstant = function (tz, y, mo, d, hh, mi) {
    let guess = Date.UTC(y, mo - 1, d, hh, mi);
    for (let i = 0; i < 3; i++) {
      const off = G.zoneOffsetMs(new Date(guess), tz);
      guess = Date.UTC(y, mo - 1, d, hh, mi) - off;
    }
    return new Date(guess);
  };

  // Minutes-of-day (wall clock) in tz for an instant
  G.minutesInZone = function (date, tz) {
    const p = G.zonedParts(date, tz);
    return p.hour * 60 + p.minute;
  };
  G.dayKeyInZone = function (date, tz) {
    const p = G.zonedParts(date, tz);
    return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  };

  // Return `*` only when the arrival is on a later local calendar date than
  // the departure. Both instants must be compared in their own airport zones;
  // the device's current date is irrelevant.
  G.dayDelta = function (instant, tz, fromInstant, fromTz) {
    if (!instant || !fromInstant) return "";
    const asDate = (x) => { const d = x instanceof Date ? x : new Date(typeof x === "number" ? x : NaN); return isNaN(d.getTime()) ? null : d; };
    const a = asDate(instant), b = asDate(fromInstant);
    if (!a || !b) return "";
    const date = G.dayKeyInZone(a, tz);
    const from = G.dayKeyInZone(b, fromTz || tz);
    const days = Math.round((Date.parse(date + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
    return days > 0 ? "*" : "";
  };

  /* ---- flight vertical profile (fraction of block time -> altitude ft, ground speed km/h) ---- */
  G.profile = function (t, distKm) {
    const cruiseAlt = Math.min(41000, 29000 + distKm * 1.6);
    const cruiseSpd = Math.min(920, 640 + distKm * 0.55); // km/h ground speed
    let alt, spd;
    if (t < 0.07) { alt = cruiseAlt * (t / 0.07) ** 1.35; spd = 240 + (cruiseSpd - 240) * (t / 0.07); }
    else if (t > 0.88) { const u = (1 - t) / 0.12; alt = cruiseAlt * Math.min(1, u ** 1.25); spd = 240 + (cruiseSpd - 240) * Math.min(1, u); }
    else { alt = cruiseAlt * (0.985 + 0.015 * Math.sin(t * 30)); spd = cruiseSpd; }
    return { altFt: Math.round(alt), spdKt: Math.round(spd * 0.5399568), cruiseAlt, phase: t < 0.07 ? "Climbing" : t > 0.88 ? "Descending" : "Cruising" };
  };
})();
