/* Flightkick — journal: passport stats, import/export (CSV/ICS/text), sharing snapshots.
 * DOM-free except functions that explicitly touch canvas/download. */
(function () {
  const J = (window.Journal = {});

  /* ---------- passport statistics over completed flights ---------- */
  J.passportStats = function (trips, now) {
    const st = { flights: 0, km: 0, hours: 0, airports: new Set(), countries: new Set(), airlines: {}, longest: null, firstDate: null, lastDate: null };
    for (const f of trips) {
      let p; try { p = Engine.plan(f); } catch (e) { continue; }
      const arrRef = p.gateArrEst || p.gateArrSched;
      if (!arrRef || arrRef.getTime() > now.getTime()) continue; // only completed flights
      st.flights++;
      st.km += p.distKm;
      st.hours += p.block / 60;
      if (p.apO) { st.airports.add(p.flight.from); if (p.apO.country) st.countries.add(p.apO.country); }
      if (p.apD) { st.airports.add(p.flight.to); if (p.apD.country) st.countries.add(p.apD.country); }
      const al = f.airline || "??";
      st.airlines[al] = (st.airlines[al] || 0) + 1;
      if (!st.longest || p.distKm > st.longest.km) st.longest = { km: Math.round(p.distKm), label: `${f.from}–${f.to}`, flight: Engine.flightTitle(f) };
      const depT = p.depSched.getTime();
      if (!st.firstDate || depT < st.firstDate) st.firstDate = depT;
      if (!st.lastDate || depT > st.lastDate) st.lastDate = depT;
    }
    st.airlineList = Object.entries(st.airlines).sort((a, b) => b[1] - a[1]);
    return st;
  };

  /* ---------- duplicate detection key ---------- */
  J.dedupeKey = (t) => `${(t.airline || "").toUpperCase()}|${String(t.num || "").toUpperCase()}|${(t.from || "").toUpperCase()}|${(t.to || "").toUpperCase()}|${t.date || ""}`;

  /* ---------- CSV ---------- */
  const COLMAP = { airline: "airline", al: "airline", carrier: "airline", iata: "airline", num: "num", flight: "num", number: "num", flightno: "num", from: "from", origin: "from", src: "from", to: "to", dest: "to", destination: "to", date: "date", deptime: "depTime", departuretime: "depTime", dep: "depTime", seat: "seat", bookingref: "bookingRef", booking: "bookingRef", ref: "bookingRef" };

  J.parseCSV = function (text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
    if (!lines.length) return [];
    const splitLine = (line) => {
      const out = []; let cur = "", q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
        else if (c === '"') q = true;
        else if (c === ",") { out.push(cur); cur = ""; }
        else cur += c;
      }
      out.push(cur); return out.map((s) => s.trim());
    };
    const headRaw = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
    const hasHeader = headRaw.some((h) => COLMAP[h]);
    if (!hasHeader) return []; // header row required (keeps imports unambiguous)
    const cols = headRaw.map((h) => COLMAP[h] || null);
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitLine(lines[i]);
      const t = {};
      cols.forEach((c, ci) => { if (c && cells[ci]) t[c] = cells[ci]; });
      if (!t.from || !t.to || !t.date) continue;
      t.from = t.from.toUpperCase().slice(0, 3); t.to = t.to.toUpperCase().slice(0, 3);
      t.airline = (t.airline || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 2);
      t.num = String(t.num || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "1";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) {
        const dparts = t.date.split(/[\/.]/); // e.g. 12/03/2026 or 2026.03.12
        if (dparts.length === 3) {
          let [a, b, c] = dparts;
          if (a.length === 4) t.date = `${a}-${b.padStart(2, "0")}-${c.padStart(2, "0")}`;
          else t.date = `${c}-${a.padStart(2, "0")}-${b.padStart(2, "0")}`; // assume M/D/Y
        } else continue;
      }
      if (t.depTime && !/^\d{1,2}:\d{2}$/.test(t.depTime)) delete t.depTime;
      rows.push({ airline: t.airline, num: t.num, from: t.from, to: t.to, date: t.date, depTime: t.depTime || "", seat: (t.seat || "").toUpperCase(), bookingRef: (t.bookingRef || "").toUpperCase() });
    }
    return rows;
  };

  J.tripsToCSV = function (trips) {
    const esc = (v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const head = "airline,num,from,to,date,depTime,status,equip,distance_km,departures_local,arrives_local";
    const lines = [head];
    for (const f of trips) {
      let p; try { p = Engine.plan(f); } catch (e) { continue; }
      const loc = (d, tz) => d ? Geo.zonedParts(d, tz) : null;
      const o = loc(p.depEst || p.depSched, p.tzO), a = loc((p.delayMin && p.arrEst) ? p.arrEst : p.arrSched, p.tzD);
      lines.push([f.airline, f.num, f.from, f.to, f.date, f.depTime || "", p.cancelled ? "cancelled" : (p.delayMin ? `delayed+${p.delayMin}m` : "scheduled"), p.equip, Math.round(p.distKm), o ? `${o.hour}:${String(o.minute).padStart(2, "0")}` : "", a ? `${a.hour}:${String(a.minute).padStart(2, "0")}` : ""].map((x) => esc(String(x))).join(","));
    }
    return lines.join("\n");
  };

  /* ---------- iCalendar ---------- */
  const icsDate = (d) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
  J.tripsToICS = function (trips) {
    const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Flightkick//Flight Tracker//EN", "CALSCALE:GREGORIAN"];
    for (const f of trips) {
      let p; try { p = Engine.plan(f); } catch (e) { continue; }
      const dep = (p.depEst || p.depSched), arr = ((p.delayMin && p.arrEst) ? p.arrEst : p.arrSched);
      out.push("BEGIN:VEVENT", `UID:flightkick-${f.id}@local`, `DTSTAMP:${icsDate(new Date())}`, `DTSTART:${icsDate(dep)}`, `DTEND:${icsDate(arr)}`,
        `SUMMARY:${Engine.flightTitle(f)} ${f.from}-${f.to} (${DBA.airlineName(f.airline)})`,
        `LOCATION:Airport ${f.from}, ${p.apO ? p.apO.city : ""}`.replace(/,$/, ""),
        `DESCRIPTION:${(p.cancelled ? "CANCELLED\\n" : "") + (p.gate ? "Dep gate " + p.gate + "\\n" : "") + "Aircraft " + p.equip}`.replace(/\n/g, "\\n"),
        "END:VEVENT");
    }
    out.push("END:VCALENDAR");
    return out.join("\r\n");
  };

  /* ---------- structured itinerary text ---------- */
  J.itineraryText = function (trips) {
    const lines = ["FLIGHTKICK — TRIP ITINERARY", `Generated ${new Date().toDateString()}`, "=".repeat(38), ""];
    const sorted = trips.slice().sort((a, b) => Engine.plan(a).depSched - Engine.plan(b).depSched);
    for (const f of sorted) {
      const p = Engine.plan(f);
      const t = (d, tz) => U.fmtClock(Geo.minutesInZone(d, tz), false);
      lines.push(`${Geo.dayKeyInZone(p.depSched, p.tzO)}  ${Engine.flightTitle(f)}  ${DBA.airlineName(f.airline)}`);
      lines.push(`  ${f.from} ${p.apO ? p.apO.city : ""} ${t(p.depEst || p.depSched, p.tzO)}  →  ${f.to} ${p.apD ? p.apD.city : ""} ${t((p.delayMin && p.arrEst) ? p.arrEst : p.arrSched, p.tzD)}${p.cancelled ? "   [CANCELLED]" : ""}`);
      if (!p.cancelled) lines.push(`  Terminal ${p.terminal} · Gate ${p.gate} · ${p.equip}${f.seat ? " · Seat " + f.seat : ""}`);
      lines.push("");
    }
    return lines.join("\n");
  };

  /* ---------- sanitized share snapshot (no booking refs, seats or private notes) ---------- */
  J.snapshot = function (f) {
    const p = Engine.plan(f), st = Engine.stateAt(f, new Date());
    const t = (d, tz) => U.fmtClock(Geo.minutesInZone(d, tz), false);
    return [
      `${Engine.flightTitle(f)} · ${DBA.airlineName(f.airline)}`,
      `${f.from} (${p.apO ? p.apO.city : ""}) → ${f.to} (${p.apD ? p.apD.city : ""})`,
      `Dep ${t(p.depEst || p.depSched, p.tzO)} · Arr ${t((p.delayMin && p.arrEst) ? p.arrEst : p.arrSched, p.tzD)}${p.delayMin ? " (+" + p.delayMin + "m)" : ""}`,
      `Status: ${st.chip.label} · ${Math.round(p.distKm).toLocaleString()} km`,
      "— tracked with Flightkick (private snapshot: no booking details)",
    ].join("\n");
  };

  /* ---------- passport card renderer (canvas → PNG) ---------- */
  J.drawPassportCard = function (stats, ownerName) {
    const W = 1080, H = 1520;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d");
    // background
    const g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#101a45"); g.addColorStop(1, "#3a2f8e");
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // faint great-circle arc deco
    x.strokeStyle = "rgba(255,255,255,.14)"; x.lineWidth = 5; x.setLineDash([2, 26]); x.lineCap = "round";
    x.beginPath(); x.moveTo(80, H - 260); x.quadraticCurveTo(W / 2, H + 120, W - 80, H - 420); x.stroke(); x.setLineDash([]);
    const white = "#ffffff";
    x.fillStyle = "rgba(255,255,255,.9)"; x.font = "700 34px -apple-system, Segoe UI, sans-serif";
    x.fillText("✈  FLIGHTKICK FLIGHT PASSPORT", 80, 120);
    x.fillStyle = white; x.font = "800 64px -apple-system, Segoe UI, sans-serif";
    x.fillText(ownerName || "Flight Journal", 80, 210);

    const big = (val, label, bx, by) => {
      x.fillStyle = white; x.font = "800 96px -apple-system, Segoe UI, sans-serif"; x.fillText(String(val), bx, by);
      x.fillStyle = "rgba(255,255,255,.65)"; x.font = "600 30px -apple-system, Segoe UI, sans-serif"; x.fillText(label, bx, by + 44);
    };
    big(stats.flights, "FLIGHTS", 80, 420);
    big(Math.round(stats.km).toLocaleString(), "KILOMETRES", 560, 420);
    big(Math.round(stats.hours), "HOURS FLOWN", 80, 610);
    big(stats.airports.size, "AIRPORTS", 560, 610);
    big(stats.countries.size, "COUNTRIES", 80, 800);

    // airlines
    x.fillStyle = "rgba(255,255,255,.65)"; x.font = "700 30px -apple-system, Segoe UI, sans-serif";
    x.fillText("TOP AIRLINES", 80, 940);
    x.fillStyle = white; x.font = "600 34px -apple-system, Segoe UI, sans-serif";
    const top = stats.airlineList.slice(0, 5).map(([a, n]) => `${DBA.airlineName(a)} ×${n}`).join("   ·   ") || "—";
    wrap(x, top, 80, 990, W - 160, 46);

    if (stats.longest) {
      x.fillStyle = "rgba(255,255,255,.65)"; x.font = "700 30px -apple-system, Segoe UI, sans-serif";
      x.fillText("LONGEST FLIGHT", 80, 1140);
      x.fillStyle = white; x.font = "800 44px -apple-system, Segoe UI, sans-serif";
      x.fillText(`${stats.longest.label} · ${stats.longest.km.toLocaleString()} km`, 80, 1195);
    }

    // countries chips
    x.fillStyle = "rgba(255,255,255,.65)"; x.font = "700 30px -apple-system, Segoe UI, sans-serif";
    x.fillText("COUNTRIES VISITED", 80, 1300);
    x.fillStyle = white; x.font = "600 32px -apple-system, Segoe UI, sans-serif";
    wrap(x, Array.from(stats.countries).slice(0, 40).join(" · ") || "—", 80, 1350, W - 160, 44);

    x.fillStyle = "rgba(255,255,255,.5)"; x.font = "500 26px -apple-system, Segoe UI, sans-serif";
    const range = stats.firstDate ? `${new Date(stats.firstDate).toLocaleDateString()} → ${new Date(stats.lastDate).toLocaleDateString()}` : "";
    x.fillText(range + "   ·   by Melior Industries", 80, H - 60);

    function wrap(ctx, text, tx, ty, maxW, lh) {
      const words = String(text).split(" "); let line = "", yy = ty;
      for (const w of words) {
        if (ctx.measureText(line + " " + w).width > maxW) { ctx.fillText(line, tx, yy); line = w; yy += lh; }
        else line = line ? line + " " + w : w;
      }
      ctx.fillText(line, tx, yy);
    }
    return c;
  };

  J.exportPassportPNG = function (stats, name) {
    const c = J.drawPassportCard(stats, name);
    const a = document.createElement("a");
    c.toBlob((b) => { a.href = URL.createObjectURL(b); a.download = "flightkick-passport.png"; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 300); }, "image/png");
  };
})();
