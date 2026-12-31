/* Flightkick — app shell, router & views */
(function () {
  const App = (window.App = {});
  let currentRoute = "/today";
  let lastRenderAt = 0;

  const viewEl = U.$("#view");
  const headerEl = U.$("#header");
  const tabbarEl = U.$("#tabbar");

  /* ================= helpers ================= */
  function clock24() { return Store.settings.clock24; }
  function now() { return Store.now(); }

  // wall-clock display for an instant in a zone, with +1d marker
  function timeIn(instant, tz) {
    const mins = Geo.minutesInZone(instant, tz);
    return U.fmtClock(mins, clock24());
  }
  function dayDelta(instant, tz, fromInstant, fromTz) {
    return Geo.dayDelta(instant, tz, fromInstant || now(), fromTz || tz);
  }

  function setHeader(title, sub, backTo) {
    headerEl.innerHTML = "";
    const row = U.h("div", { class: "header-row" });
    if (backTo != null) {
      const back = U.h("button", { class: "btn small", style: { padding: "7px 11px", background: "transparent", color: "var(--accent)", fontSize: "16px" }, "aria-label": "Back" });
      back.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M15 4.5 8 12l7 7.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      back.addEventListener("click", () => { U.vibrate(); App.go(backTo); });
      row.appendChild(back);
    }
    row.appendChild(U.h("div", { class: "big-title", text: title }));
    headerEl.appendChild(row);
    if (sub) headerEl.appendChild(U.h("div", { class: "sub", text: sub }));
  }

  function setTabActive(route) {
    if (route === "/passport") route = "/trips";
    U.$$("#tabbar .tab").forEach((t) => t.classList.toggle("active", route.startsWith(t.dataset.route || "§")));
  }

  function updateBadge() {
    const b = U.$("#alert-badge");
    const n = Store.unreadCount();
    b.hidden = n === 0;
    b.textContent = n > 9 ? "9+" : String(n);
  }

  function toast(msg) {
    const t = U.h("div", { class: "toast", text: msg });
    U.$("#toast-root").appendChild(t);
    setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; }, 2600);
    setTimeout(() => t.remove(), 3100);
  }
  App.toast = toast;

  /* ================= flight card ================= */
  function statusChip(st) { return U.h("span", { class: `chip ${st.chip.cls}`, text: st.chip.label }); }

  function airlineLogo(code) {
    const d = U.h("span", { class: "fc-code", style: { background: "var(--hero-2)", color: "#fff", borderRadius: "6px", padding: "3px 6px", fontSize: "10.5px", letterSpacing: ".4px" }, text: code || "?" });
    return d;
  }

  function flightCard(f, opts) {
    opts = opts || {};
    const st = Engine.stateAt(f, now());
    const p = st.plan;
    const arrivalNextDay = dayDelta(p.arrSched, p.tzD, p.depSched, p.tzO);
    const card = U.h("div", { class: "card flight-card", tabindex: "0", role: "button" });

    // top row: airline + chip
    const top = U.h("div", { class: "fc-top" }, [
      U.h("div", { class: "fc-airline" }, [airlineLogo(f.airline || "··"), U.h("span", { text: (DBA.airlineName(f.airline) || "").slice(0, 34), style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } })]),
      statusChip(st),
    ]);

    // main row — big time = effective (estimated when delayed), struck-through sched beside it
    const showEst = p.delayMin && st.phase !== "arrived" && !p.cancelled;
    const depT = U.h("div", { class: "fc-time" + (showEst ? " est" : "") });
    if (showEst) depT.appendChild(U.h("s", { text: timeIn(p.depSched, p.tzO) }));
    depT.appendChild(document.createTextNode(timeIn(showEst ? p.depEst : p.depSched, p.tzO)));
    const arrT = U.h("div", { class: "fc-time" + (showEst ? " est" : "") });
    if (showEst) arrT.appendChild(U.h("s", { text: timeIn(p.arrSched, p.tzD) }));
    arrT.appendChild(document.createTextNode(timeIn(showEst ? p.arrEst : p.arrSched, p.tzD)));

    const main = U.h("div", { class: "fc-main" }, [
      U.h("div", { class: "fc-end" }, [depT, U.h("div", { class: "fc-code", text: f.from })]),
      U.h("div", { class: "fc-mid" }, [U.h("div", { class: "fc-arrow" }), U.h("div", { class: "fc-dur", text: U.fmtDur(p.block) })]),
      U.h("div", { class: "fc-end", style: { textAlign: "right" } }, [arrT, U.h("div", { class: "fc-code", text: f.to + (arrivalNextDay ? " *" : "") })]),
    ]);

    // bottom meta row
    const bits = [];
    if (st.phase === "cancelled") bits.push(U.h("span", { html: `<b>Cancelled</b>` }));
    else if (["checkin"].includes(st.phase)) bits.push(U.h("span", { html: `Check-in desk <b>${p.checkinDesk}</b>` }));
    else if (st.phase === "gate-open" || st.phase === "boarding") bits.push(U.h("span", { html: `Gate <b>${p.gate}</b> · Terminal <b>${p.terminal}</b>` }));
    else if (st.phase === "boarding") bits.push(U.h("span", { text: "" }));
    else if (st.phase === "enroute" || st.phase === "landed-taxi") bits.push(U.h("span", { html: `Gate <b>${p.arrGate}</b> · Bags <b>${p.carousel}</b>` }));
    else if (st.phase === "arrived") bits.push(U.h("span", { html: `Arrived gate <b>${p.arrGate}</b> · Bags <b>${p.carousel}</b>` }));
    else bits.push(U.h("span", { html: `Terminal <b>${p.terminal}</b> · Gate <b>${p.gate}</b>` }));
    if (f.seat) bits.push(U.h("span", { html: `Seat <b>${f.seat}</b>` }));
    bits.push(U.h("span", { text: `${p.equip}` }));
    if (window.Live && Live.fix(f)) bits.push(U.h("span", { style: { color: "var(--enroute)", fontWeight: "700" }, text: "📡 live" }));

    card.appendChild(top); card.appendChild(main); card.appendChild(U.h("div", { class: "fc-bottom" }, bits));
    const open = () => App.go("/trip/" + f.id);
    card.addEventListener("click", open);
    return card;
  }

  // compact row for itinerary lists
  function legRow(f) {
    const st = Engine.stateAt(f, now());
    const p = st.plan;
    const r = U.h("div", { class: "row tappable" }, [
      airlineLogo(f.airline || "··"),
      U.h("div", { class: "grow" }, [
        U.h("div", { class: "label", text: `${f.from} → ${f.to}` }),
        U.h("div", { class: "caption", text: `${Engine.flightTitle(f)} · ${timeIn(p.depSched, p.tzO)} – ${timeIn(p.arrSched, p.tzD)}` }),
      ]),
      statusChip(st),
    ]);
    r.addEventListener("click", () => App.go("/trip/" + f.id));
    return r;
  }

  function connectionCard(prevF, nextF) {
    const info = Engine.connectionInfo(prevF, nextF, now());
    if (!info) return null;
    const cls = info.level === "risk" ? "risk" : info.level === "tight" ? "warn" : "";
    const icon = info.level === "ok" ? "🔗" : info.level === "tight" ? "⚠️" : "❌";
    let msg;
    if (info.level === "missed") msg = `Connection missed — ${Engine.flightTitle(prevF)} arrives after ${Engine.flightTitle(nextF)} departs.`;
    else if (info.level === "risk") msg = `Risky connection at ${info.airport.city} — only ${Math.max(0, info.groundMin)} min on the ground (min ${info.mct}).`;
    else if (info.level === "tight") msg = `Tight connection at ${info.airport.city} — ${U.fmtDur(info.groundMin)} on the ground.`;
    else msg = `Connection at ${info.airport.city} — ${U.fmtDur(info.groundMin)} on the ground.`;
    return U.h("div", { class: "conn-card " + cls }, [U.h("span", { text: icon }), U.h("span", { text: msg })]);
  }

  /* ---------- live watch lifecycle (one watched flight at a time) ---------- */
  let activeWatch = null;
  function startWatch(f) {
    if (activeWatch) { activeWatch(); activeWatch = null; }
    if (window.Live) {
      if (Store.settings.livePositions) activeWatch = Live.watch(f);
      Live.refreshOps(f); // one throttled pull of fresh delays/estimated times/gates
    }
  }

  /* ================= TODAY ================= */
  function renderToday() {
    setHeader("Today", U.fmtDayLong(now()) + (Store.settings.timeOffsetMs ? " · ⏰ time travel" : ""));
    const v = fresh();
    const n = now();
    const trips = Store.trips().map((f) => ({ f, st: Engine.stateAt(f, n), p: Engine.plan(f) }));

    if (!trips.length) { v.appendChild(emptyState("✈️", "No flights yet", "Add your first flight and Flightkick will track gates, boarding, delays and landings — entirely on this device.")); return; }

    // Priority: every real flight actually flying right now, including a
    // red-eye that departed yesterday. The schedule decides "in the air";
    // a real adsb.lol fix adds the true position on top.
    const airborne = trips.filter((x) => ["enroute", "landed-taxi"].includes(x.st.phase));
    const atGate = trips.filter((x) => ["gate-open", "boarding"].includes(x.st.phase));
    const upcoming = trips.filter((x) => x.st.phase === "checkin" || (x.st.phase === "scheduled" && x.p.depSched - n < 26 * U.HOUR && x.p.arrSched > n.getTime()));
    const hero = atGate[0] || upcoming[0];
    const listed = new Set(airborne.map((x) => x.f.id));
    if (hero) listed.add(hero.f.id);

    if (airborne.length) {
      v.appendChild(U.h("div", { class: "section-title", text: "In the air now" }));
      airborne.forEach((x) => { try { Live.refresh(x.f).catch(() => {}); } catch (e) {} });
      airborne.forEach((x) => v.appendChild(airCard(x.f, x.st)));
    }
    if (hero) v.appendChild(heroCard(hero.f, hero.st));

    // upcoming grouped by day (from today onward), skipping hero
    const byDay = new Map();
    for (const x of trips) {
      if (listed.has(x.f.id)) continue; // already shown in "In the air now" or as the hero
      if (x.p.arrSched.getTime() < n.getTime() - 2 * U.HOUR) continue; // past
      const k = Geo.dayKeyInZone(x.p.depSched, x.p.tzO);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(x.f);
    }
    const keys = Array.from(byDay.keys()).sort();
    for (const k of keys) {
      const d = U.parseKey(k);
      const rel = U.relDay(k, U.localKey(n));
      v.appendChild(dayHead(rel || U.fmtDayLong(d), byDay.get(k).length + " flight" + (byDay.get(k).length > 1 ? "s" : "")));
      const list = byDay.get(k);
      list.forEach((f, i) => {
        v.appendChild(flightCard(f));
        if (i < list.length - 1) { const c = connectionCard(f, list[i + 1]); if (c) v.appendChild(c); }
      });
    }

    // recently arrived strip
    const recent = trips.filter((x) => x.st.phase === "arrived" && x.p.gateArrEst > n.getTime() - 36 * U.HOUR);
    if (recent.length) {
      v.appendChild(U.h("div", { class: "section-title", text: "Recently arrived" }));
      recent.slice(0, 4).forEach((x) => v.appendChild(flightCard(x.f)));
    }
    if (!keys.length && !hero) v.appendChild(emptyState("🛫", "Nothing flying today", "Tap + to add a flight for any day."));
  }

  function dayHead(label, count) {
    return U.h("div", { class: "day-head" }, [U.h("b", { text: label }), U.h("span", { text: count })]);
  }

  function heroCard(f, st) {
    const p = st.plan;
    const card = U.h("div", { class: "hero-card" });
    startWatch(f);
    const live = Live.enrich(f, null); // REAL adsb.lol fix only — never an invented position
    const map = expandableMap(MapView.build({ fromAp: p.apO, apD: null, toAp: p.apD, progress: st.progress, live, height: 178 }), f);
    card.appendChild(map);

    let statusLine = "", countLabel = "";
    if (p.cancelled) { statusLine = "Cancelled"; countLabel = "This flight has been cancelled"; }
    else if (st.phase === "checkin") { statusLine = "Check-in open"; countLabel = `Departs in ${U.fmtCountdown(p.depEst - now())}`; }
    else if (st.phase === "gate-open") { statusLine = `At the gate · ${p.gate}`; countLabel = `Boarding in ${U.fmtCountdown(p.boardingEst - now())}`; }
    else if (st.phase === "boarding") { statusLine = "Now boarding"; countLabel = `Pushback in ~${U.fmtCountdown(p.depEst - now() + 25 * U.MIN)}`; }
    else if (st.phase === "enroute" || st.phase === "landed-taxi") { statusLine = live ? live.phaseLabel : "En route"; countLabel = live ? `Touchdown in ${U.fmtCountdown(live.etaMs)} · ${live.altFt.toLocaleString()} ft` : ""; }
    else if (st.phase === "arrived") { statusLine = "Arrived"; countLabel = `Welcome to ${p.apD ? p.apD.city : f.to} · bags on ${p.carousel}`; }

    const body = U.h("div", { class: "hero-body" }, [
      U.h("div", { style: { display: "flex", alignItems: "center", gap: "10px" } }, [
        U.h("div", { style: { flex: "1" } }, [
          U.h("div", { class: "hero-status", text: statusLine }),
          U.h("div", { class: "hero-count", text: `${f.from} → ${f.to}` }),
          U.h("div", { class: "hero-sub", text: countLabel }),
        ]),
        U.h("span", { class: `chip ${st.chip.cls}`, text: st.chip.label, style: { flex: "none" } }),
      ]),
    ]);
    card.appendChild(body);
    if (live) {
      const pw = Math.round(((live.progress != null ? live.progress : st.progress) || 0) * 100);
      const prog = U.h("div", { class: "progress-track", style: { margin: "0 18px 16px" } }, [U.h("div", { class: "progress-fill", style: { width: pw + "%" } })]);
      card.appendChild(prog);
    } else if (!p.cancelled && st.nextEvent) {
      const prog = U.h("div", { class: "progress-track", style: { margin: "0 18px 16px" } }, [U.h("div", { class: "progress-fill", style: { width: Math.round(U.clamp(1 - (st.nextEvent.eff - now()) / (24 * U.HOUR), 0.03, 0.97) * 100) + "%" } })]);
      card.appendChild(prog);
    }
    card.addEventListener("click", () => App.go("/trip/" + f.id));
    return card;
  }

  /* ---------- "In the air now" (Today's priority section) ----------
   * The real schedule always decides who is in the air; the map plane and the
   * alt/speed/ETA stats only ever come from a REAL adsb.lol fix. Large parts
   * of the world never broadcast ADS-B — those flights are still listed by
   * their schedule, never with a made-up position. */
  function airCard(f, st) {
    const p = st.plan;
    const fix = Live.fix(f);
    const card = U.h("div", { class: "card live-card" });
    card.appendChild(U.h("div", { class: "live-top" }, [
      U.h("div", { class: "grow" }, [
        U.h("div", { class: "label", text: Engine.flightTitle(f) }),
        U.h("div", { class: "caption", text: `${DBA.airlineName(f.airline)} · ${p.equip}` }),
      ]),
      U.h("div", { class: "row", style: { flex: "none", alignItems: "center", gap: "6px" } }, [
        statusChip(st),
        fix ? U.h("span", { class: "live-badge on", text: "live fix · adsb.lol" }) : null,
      ]),
    ]));
    card.appendChild(U.h("div", { class: "live-times" }, [
      U.h("span", {}, [U.h("b", { text: timeIn(p.depSched, p.tzO) }), U.h("small", { text: "Departed · " + (p.apO ? p.apO.city : f.from) })]),
      U.h("i", { text: p.cancelled ? "✕" : "→" }),
      U.h("span", {}, [U.h("b", { text: timeIn(p.arrSched, p.tzD) }), U.h("small", { text: "Arrives · " + (p.apD ? p.apD.city : f.to) })]),
    ]));
    if (fix) {
      card.appendChild(expandableMap(MapView.build({ fromAp: p.apO, toAp: p.apD, progress: st.progress, live: fix, height: 168 }), f));
      card.appendChild(MapView.statsStrip({ altFt: fix.altFt, spdKt: fix.spdKt, etaMs: liveEta(fix, p) }));
      const line = U.h("div", { class: "muted small", style: { margin: "6px 2px 0" } });
      if (!p.cancelled && Number.isFinite(liveEta(fix, p)) && liveEta(fix, p) > 0) line.appendChild(U.h("b", { text: `ETA ${timeIn(new Date(Date.now() + liveEta(fix, p)), p.tzD)} ${f.to} at current ground speed · ` }));
      line.appendChild(document.createTextNode(`${Math.round(fix.altFt).toLocaleString()} ft · ${Math.round(fix.spdKt).toLocaleString()} kt · heading ${Math.round(fix.hdg)}°`));
      card.appendChild(line);
    } else {
      card.appendChild(U.h("div", { class: "conn-card", style: { margin: "8px 0 0" }, text: "📡 Flying its scheduled plan — no real position available. Much of the world never broadcasts ADS-B, so Flightkick lists the schedule and never draws a fake plane." }));
      const btn = U.h("button", { class: "btn small", style: { marginTop: "8px" }, text: "Try live fix again", type: "button" });
      btn.addEventListener("click", () => {
        btn.disabled = true; btn.textContent = "Checking…";
        Live.refresh(f).then(() => {
          if (Live.fix(f)) render();
          else { btn.disabled = false; btn.textContent = "Try live fix again"; }
        }).catch(() => { btn.disabled = false; btn.textContent = "Try live fix again"; });
      });
      card.appendChild(btn);
    }
    card.addEventListener("click", () => App.go("/trip/" + f.id));
    return card;
  }

  // Arrival estimate from the REAL position at the current ground speed.
  // NaN when any input is missing — the UI then shows no ETA at all.
  function liveEta(fix, p) {
    if (!fix || !(fix.spdKt > 60) || !p.apO || !p.apD) return NaN;
    const dA = Geo.haversineKm(p.apO.lat, p.apO.lon, fix.lat, fix.lon);
    const span = dA + Geo.haversineKm(fix.lat, fix.lon, p.apD.lat, p.apD.lon);
    if (!(span > 0)) return NaN;
    const remaining = p.distKm * Math.max(0, Math.min(1, 1 - dA / span));
    return (remaining / (fix.spdKt * 1.852)) * 36e5;
  }

  /* ---------- fullscreen map — tap any map to step inside it ---------- */
  function openFullMap(f) {
    const old = document.getElementById("map-full-root");
    if (old) old.remove();
    let stopped = false, iv = null;
    const ov = U.h("div", { id: "map-full-root", class: "map-full" });
    const info = U.h("div", { class: "grow" });
    const close = U.h("button", { class: "mf-close", type: "button", "aria-label": "Close map", text: "✕" });
    const body = U.h("div", { class: "mf-body" });
    const foot = U.h("div", { class: "mf-foot muted small" });
    ov.appendChild(U.h("div", { class: "mf-head" }, [info, close]));
    ov.appendChild(body);
    ov.appendChild(foot);

    function draw() {
      if (stopped) return;
      let p = null, st = null, fix = null;
      try { p = Engine.plan(f); st = Engine.stateAt(f, now()); fix = Live.fix(f); } catch (e) { p = null; }
      info.innerHTML = "";
      info.appendChild(U.h("div", { class: "mf-title", text: Engine.flightTitle(f) }));
      info.appendChild(U.h("div", { class: "mf-sub", text: `${f.from} → ${f.to}${fix ? " · live via adsb.lol" : " · scheduled route"}` }));
      body.innerHTML = "";
      if (!p || !p.apO || !p.apD) { foot.textContent = "Unknown airports — no route to draw."; return; }
      const rect = body.getBoundingClientRect();
      const asp = rect.width > 0 && rect.height > 0 ? U.clamp(rect.width / rect.height, 0.45, 2.4) : 0.85;
      body.appendChild(MapView.build({ fromAp: p.apO, toAp: p.apD, progress: st.progress, live: fix, fill: true, aspect: asp }));
      foot.innerHTML = "";
      if (fix) {
        foot.appendChild(MapView.statsStrip({ altFt: fix.altFt, spdKt: fix.spdKt, etaMs: liveEta(fix, p) }));
        const eta = liveEta(fix, p);
        if (Number.isFinite(eta) && eta > 0) foot.appendChild(U.h("div", { class: "center", style: { marginTop: "8px" }, text: `ETA ${timeIn(new Date(Date.now() + eta), p.tzD)} ${f.to} at current ground speed` }));
      } else {
        foot.textContent = "No real position right now — showing the scheduled route only.";
      }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      if (iv) clearInterval(iv);
      document.removeEventListener("keydown", onKey);
      ov.remove();
    }
    function onKey(e) { if (e.key === "Escape") stop(); }
    close.addEventListener("click", () => { U.vibrate(); stop(); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(ov); // attach first so draw() can measure the box
    draw();
    if (window.Live) Live.refresh(f).catch(() => {});
    iv = setInterval(() => {
      if (document.hidden) return;
      if (window.Live) Live.refresh(f).catch(() => {});
      draw();
    }, 20e3);
  }

  // Small ⤢ affordance + tap handler so a card map opens fullscreen without
  // triggering the card's own "open detail" click.
  function expandableMap(mapEl, f) {
    mapEl.classList.add("map-tappable");
    mapEl.appendChild(U.h("div", { class: "map-expand", html: "⤢" }));
    mapEl.addEventListener("click", (e) => { e.stopPropagation(); U.vibrate(8); openFullMap(f); });
    return mapEl;
  }

  function emptyState(emoji, title, p) {
    return U.h("div", { class: "empty" }, [U.h("div", { class: "big", text: emoji }), U.h("h3", { text: title }), U.h("p", { text: p })]);
  }

  function navCard(emoji, title, sub, fn) {
    const r = U.h("div", { class: "row tappable" }, [
      U.h("span", { text: emoji, style: { fontSize: "21px" } }),
      U.h("div", { class: "grow" }, [U.h("div", { class: "label", text: title }), U.h("div", { class: "caption", text: sub })]),
      chev(),
    ]);
    r.addEventListener("click", fn);
    return r;
  }
  function chev() {
    const s = U.h("span", { class: "chev" });
    s.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M9 4.5 16 12l-7 7.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return s;
  }

  /* ================= TRIPS ================= */
  function renderTrips() {
    const its = Store.itineraries();
    const n = now();
    setHeader("My Trips", its.length ? `${its.length} trip${its.length > 1 ? "s" : ""} · ${Store.trips().length} flights` : null);
    const v = fresh();
    if (!Store.trips().length) { v.appendChild(emptyState("🧳", "Your trips will live here", "Every flight you add is grouped into itineraries with connection tracking — no account, no cloud.")); return; }

    v.appendChild(U.h("div", { class: "list" }, [navCard("🛂", "Flight Passport", "Completed history, countries visited & airline stats", () => App.go("/passport"))]));

    const upcoming = [], past = [];
    its.forEach((it) => {
      const last = it[it.length - 1];
      const p = Engine.plan(last);
      (p.gateArrEst && p.gateArrEst < n ? past : upcoming).push(it);
    });

    if (!upcoming.length) v.appendChild(U.h("div", { class: "section-title", text: "No upcoming trips" }));
    upcoming.forEach((it) => v.appendChild(itineraryCard(it)));
    if (past.length) {
      v.appendChild(U.h("div", { class: "section-title", text: "Past trips" }));
      past.slice(-6).reverse().forEach((it) => v.appendChild(itineraryCard(it, true)));
    }
  }

  function itineraryCard(it, muted) {
    const first = it[0], last = it[it.length - 1];
    const p1 = Engine.plan(first), pL = Engine.plan(last);
    const card = U.h("div", { class: "card" });
    const head = U.h("div", { style: { padding: "14px 16px 8px", display: "flex", alignItems: "baseline", gap: "9px" } }, [
      U.h("b", { text: `${first.from} → ${last.to}`, style: { fontSize: "17.5px", fontWeight: "730" } }),
      U.h("span", { class: "muted small mono", text: Geo.dayKeyInZone(p1.depSched, p1.tzO) + (it.length > 1 ? ` · ${it.length} legs` : "") }),
    ]);
    card.appendChild(head);
    const list = U.h("div");
    it.forEach((f, i) => {
      list.appendChild(legRow(f));
      if (i < it.length - 1) { const c = connectionCard(f, it[i + 1]); if (c) { const w = U.h("div", { style: { padding: "0 12px" } }, [c]); list.appendChild(w); } }
    });
    card.appendChild(list);
    if (muted) card.style.opacity = ".72";
    return card;
  }

  /* ================= FLIGHT DETAIL ================= */
  function renderDetail(id) {
    const f = Store.getTrip(id);
    if (!f) { App.go("/today", true); return; }
    const st = Engine.stateAt(f, now());
    const p = st.plan;
    const trackerSchedule = f.scheduleSource === "flightaware" && !f.simulated;
    setHeader(Engine.flightTitle(f), `${DBA.airlineName(f.airline)} · ${p.equip}${p.reg ? " · " + p.reg : ""}`, prevListRoute());
    const v = fresh();

    // hero route
    const hero = U.h("div", { class: "card" });
    startWatch(f);
    const live = Live.enrich(f, null); // REAL adsb.lol fix only — never an invented position
    if (!p.cancelled) hero.appendChild(expandableMap(MapView.build({ fromAp: p.apO, toAp: p.apD, progress: st.progress, live, height: 205 }), f));

    const routeRow = U.h("div", { class: "dh-route" }, [
      U.h("span", { class: "dh-code", text: f.from }),
      U.h("span", { class: "dh-arrow", text: p.cancelled ? "✕" : "→" }),
      U.h("span", { class: "dh-code", text: f.to }),
    ]);
    const depEst = p.delayMin && !p.cancelled, arrEst = p.delayMin && !p.cancelled;
    const times = U.h("div", { class: "dh-times" }, [
      U.h("span", {}, [depEst ? U.h("span", { class: "old", text: timeIn(p.depSched, p.tzO) }) : null, U.h("span", { class: depEst ? "est" : "", text: timeIn(depEst ? p.depEst : p.depSched, p.tzO) })]),
      U.h("span", {}, [arrEst ? U.h("span", { class: "old", text: timeIn(p.arrSched, p.tzD) }) : null, U.h("span", { class: arrEst ? "est" : "", text: timeIn(arrEst ? p.arrEst : p.arrSched, p.tzD) })]),
    ]);
    const subBits = [`${p.apO ? p.apO.city : f.from} → ${p.apD ? p.apD.city : f.to}`, U.fmtDur(p.block), Math.round(p.distKm).toLocaleString() + " km"];
    if (dayDelta(p.arrSched, p.tzD, p.depSched, p.tzO)) subBits.push("arrives next day");
    hero.appendChild(U.h("div", { class: "detail-hero" }, [routeRow, times, U.h("div", { class: "dh-sub", text: subBits.join(" · ") })]));

    const chipRow = U.h("div", { style: { display: "flex", justifyContent: "center", gap: "8px", padding: "0 14px 14px" } }, [statusChip(st)]);
    if (st.nextEvent && !p.cancelled && st.phase !== "arrived") chipRow.appendChild(U.h("span", { class: "chip gate", text: `${st.nextEvent.title} in ${U.fmtCountdown(st.nextEvent.eff - now())}` }));
    hero.appendChild(chipRow);

    if (live) {
      hero.appendChild(MapView.statsStrip(live));
      const prog = live.progress != null ? live.progress : st.progress;
      hero.appendChild(U.h("div", { class: "progress-track" }, [U.h("div", { class: "progress-fill", style: { width: Math.round((prog || 0) * 100) + "%" } })]));
      if (live.real && !["enroute", "landed-taxi"].includes(st.phase)) {
        hero.appendChild(U.h("div", { class: "conn-card", style: { margin: "2px 12px 6px" }, text: `📡 The aircraft flying this flight is airborne right now at ${live.altFt.toLocaleString()} ft — Flightkick's schedule may differ from reality.` }));
      }
      if (live.real) {
        const ageS = Math.max(1, Math.round((live.ageMs || 0) / 1000));
        hero.appendChild(U.h("div", { class: "muted small center", style: { padding: "2px 0 10px" }, text: `📡 live tracking · ${live.callsign || ""}${live.reg ? " · " + live.reg : ""} · adsb.lol · ${ageS}s ago` }));
      }
    } else if (Store.settings.livePositions) {
      // explicit feedback about the live check — silence used to feel like breakage
      const lstat = Live.status(f);
      let line = null;
      if (lstat.state === "not-airborne") line = `📡 Checked ${lstat.tried || Engine.flightTitle(f)} — that aircraft isn't airborne right now. It'll appear here the moment it's flying.`;
      else if (lstat.state === "checking") line = "📡 Checking live position…";
      else if (lstat.state === "retry") line = `📡 Live check for ${lstat.tried || Engine.flightTitle(f)} failed — retrying automatically.`;
      else if (lstat.state === "unavailable") line = "📡 Live data needs `python server.py` running — it proxies adsb.lol for the browser. Everything else works without it.";
      if (line) hero.appendChild(U.h("div", { class: "muted small center", style: { padding: "0 18px 12px" }, text: line }));
    }
    v.appendChild(hero);

    const realOps = trackerSchedule && !!(f.realGateO || f.realGateD || Number.isFinite(+f.depEpochEst) || Number.isFinite(+f.depDelayMin));
    const scheduleNote = U.h("div", { class: "schedule-source " + (trackerSchedule ? "real" : "simulated") }, [
      U.h("div", { class: "schedule-source-title", text: trackerSchedule ? (realOps ? "Real schedule, gates & delays" : "Real schedule · simulated operations") : "Simulated schedule & operations" }),
      U.h("div", { class: "schedule-source-sub", text: trackerSchedule
        ? (f.scheduleLabel || "FlightAware scheduled flight")
        : (f.scheduleLabel || "Offline example — not a dated tracker result") }),
    ]);
    if (trackerSchedule && f.scheduleUrl) scheduleNote.appendChild(U.h("a", { href: f.scheduleUrl, target: "_blank", rel: "noopener noreferrer", text: "View tracker schedule ↗", style: { color: "var(--accent)", fontSize: "12px", marginTop: "5px", display: "inline-block" } }));
    v.appendChild(scheduleNote);

    // real route of the actual aircraft (adsbdb.com)
    const rt = window.Live && Live.route(f);
    if (rt) {
      const differs = !(rt.from === f.from && rt.to === f.to);
      const rtCard = U.h("div", { class: "card", style: { padding: "13px 16px" } }, [
        U.h("div", { style: { fontWeight: "700", fontSize: "15px", marginBottom: "4px" }, text: `🛰 Real route of this aircraft · ${rt.from} → ${rt.to}` }),
        U.h("div", { class: "muted small", text: `${rt.originName ? rt.originName + "  →  " : ""}${rt.destName || ""}${rt.airline ? " · " + rt.airline : ""}` }),
        differs ? U.h("div", { class: "conn-card warn", style: { margin: "9px 0 0" }, text: `Heads up — you logged this as ${f.from}→${f.to}, but the aircraft is actually flying ${rt.from}→${rt.to}.` }) : null,
        U.h("div", { class: "muted small", style: { marginTop: "6px" }, text: "Source: adsbdb.com (community ADS-B)" }),
      ]);
      v.appendChild(rtCard);
    }

    // actions
    const acts = U.h("div", { class: "btn-row" });
    const shareBtn = U.h("button", { class: "btn", text: "Share" });
    shareBtn.addEventListener("click", () => shareFlight(f));
    const editBtn = U.h("button", { class: "btn", text: "Edit" });
    editBtn.addEventListener("click", () => openEditSheet(f));
    acts.appendChild(shareBtn); acts.appendChild(editBtn);
    if (p.cancelled) { const r = U.h("button", { class: "btn", text: "Reinstate" }); r.addEventListener("click", () => { Store.updateTrip(f.id, { cancelled: false }); render(); }); acts.appendChild(r); }
    else { const cx = U.h("button", { class: "btn danger", text: "Cancel flight" }); cx.addEventListener("click", () => { if (confirm(`Mark ${Engine.flightTitle(f)} as cancelled?`)) { Store.updateTrip(f.id, { cancelled: true }); render(); } }); acts.appendChild(cx); }
    v.appendChild(acts);

    // connection to next leg
    const trips = Store.trips();
    for (const other of trips) {
      if (other.id === f.id) continue;
      const c = connectionCard(f, other);
      if (c) { v.appendChild(U.h("div", { class: "section-title", text: "Connection" })); v.appendChild(c); }
    }

    // inbound aircraft & turnaround
    if (["scheduled", "checkin", "gate-open", "boarding"].includes(st.phase)) {
      const inb = Engine.inboundFor(f);
      if (inb) {
        v.appendChild(U.h("div", { class: "section-title", text: "Inbound aircraft" }));
        const cls = inb.level === "late-in" ? "risk" : inb.level === "tight" ? "warn" : "";
        const icon = inb.level === "ok" ? "🛩️" : inb.level === "tight" ? "⚠️" : "❗";
        let msg = `${inb.airline}${inb.num} from ${inb.flight.from} arrives ${timeIn(inb.arrEst, p.tzO)}${inb.delayMin ? ` (+${inb.delayMin}m)` : ""}. `;
        msg += inb.slackMin < 0
          ? `Lands after this flight's departure time — expect a late pushback.`
          : `${inb.slackMin} min on the ground before departure (${inb.turnMin} min turnaround planned).`;
        v.appendChild(U.h("div", { class: "conn-card " + cls }, [U.h("span", { text: icon }), U.h("span", { text: msg })]));
      }
    }

    // timeline — tracker times & real delays adjust every row; generated rows say (est.)
    v.appendChild(U.h("div", { class: "section-title", text: "Timeline" }));
    const tl = U.h("div", { class: "card timeline" });
    const evs = Engine.eventsFor(f, now());
    let activeIdx = -1;
    if (!p.cancelled) for (let i = 0; i < evs.length; i++) if (evs[i].state === "done") activeIdx = i;
    evs.forEach((e, i) => {
      const done = p.cancelled ? false : e.state === "done";
      const active = !p.cancelled && i === activeIdx && st.phase !== "arrived" && st.phase !== "cancelled";
      const item = U.h("div", { class: "tl-item " + (active ? "active" : done ? "done" : "") }, [
        U.h("div", { class: "tl-rail" }, [U.h("div", { class: "tl-dot" }), i < evs.length - 1 ? U.h("div", { class: "tl-line" }) : null]),
        U.h("div", { class: "tl-body" }, [
          U.h("div", { class: "tl-title" }, [
            U.h("span", { text: e.title }),
            p.cancelled ? U.h("span", { class: "muted small", text: "—" }) :
              U.h("span", {}, [
                e.est && e.eff.getTime() !== e.sched.getTime() ? U.h("span", { class: "tl-time est", text: timeIn(e.eff, i >= 4 ? p.tzD : p.tzO) }) : null,
                U.h("span", { class: "tl-time" + (e.est && e.eff.getTime() !== e.sched.getTime() ? " muted small" : ""), style: e.est && e.eff.getTime() !== e.sched.getTime() ? { marginLeft: "6px" } : null, text: timeIn(e.sched, i >= 4 ? p.tzD : p.tzO) }),
              ]),
          ]),
          U.h("div", { class: "tl-sub", text: e.sub }),
        ]),
      ]);
      tl.appendChild(item);
    });
    v.appendChild(tl);

    // seat map
    const curSeat = () => (f.seats && f.seats.seat ? f.seats : (f.seat ? { cabin: SeatMap.cabinOfSeat(f, f.seat), seat: f.seat } : null));
    const cs = curSeat();
    v.appendChild(U.h("div", { class: "section-title", text: cs ? `Seat ${cs.seat}${cs.cabin === "premium" ? " · Premium" : ""} · tap to change` : "Pick your seat" }));
    const seatCard = U.h("div", { class: "card" });
    seatCard.appendChild(SeatMap.render(f, (cabin, seat) => {
      const c = curSeat();
      const next = c && c.cabin === cabin && c.seat === seat ? null : { cabin, seat };
      Store.updateTrip(f.id, { seats: next, seat: next ? next.seat : null });
      render();
    }));
    v.appendChild(seatCard);

    // aircraft & airport intel
    v.appendChild(U.h("div", { class: "section-title", text: "Flight details" }));
    const info = U.h("div", { class: "list" });
    const row = (label, value) => U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: label }), U.h("div", { class: "value", text: value })]);
    info.appendChild(row("Airline", DBA.airlineName(f.airline)));
    info.appendChild(row("Flight", Engine.flightTitle(f)));
    info.appendChild(row("Aircraft", p.equip + (p.reg ? ` · ${p.reg}` : "")));
    if (p.apO) info.appendChild(row(`${f.from} — ${p.apO.name}`, p.apO.city + ", " + p.apO.country));
    if (p.apD) info.appendChild(row(`${f.to} — ${p.apD.name}`, p.apD.city + ", " + p.apD.country));
    info.appendChild(row("Departure zone", p.tzO.replace(/_/g, " ")));
    info.appendChild(row("Arrival zone", p.tzD.replace(/_/g, " ")));
    if (!p.cancelled) {
      info.appendChild(row("Check-in desk", String(p.checkinDesk)));
      info.appendChild(row("Departure gate", `T${p.terminal} · ${p.gate}`));
      info.appendChild(row("Arrival gate", `T${p.arrTerminal} · ${p.arrGate}`));
      info.appendChild(row("Baggage carousel", String(p.carousel)));
    }
    if (f.bookingRef) info.appendChild(row("Booking ref", f.bookingRef));
    const trs = Store.tripTravelers(f);
    if (trs.length) {
      const namesRow = U.h("div", { class: "row" }, [
        U.h("div", { class: "grow label", text: "Travelers" }),
        U.h("div", { class: "value", style: { flexWrap: "wrap" } }, trs.map((t) => U.h("span", { class: "chip gate", style: { display: "inline-flex", alignItems: "center", gap: "5px" } }, [U.h("i", { style: { width: "8px", height: "8px", borderRadius: "50%", background: t.color, display: "inline-block" } }), t.name]))),
      ]);
      info.appendChild(namesRow);
    }
    if (f.notes) {
      const noteCard = U.h("div", { class: "row", style: { alignItems: "flex-start" } }, [
        U.h("div", { class: "grow" }, [U.h("div", { class: "label", text: "Private notes", style: { fontSize: "15px" } }), U.h("div", { class: "caption", text: String(f.notes), style: { whiteSpace: "pre-wrap" } })]),
      ]);
      info.appendChild(noteCard);
    }
    v.appendChild(info);

    // local change history
    if (Array.isArray(f.history) && f.history.length) {
      v.appendChild(U.h("div", { class: "section-title", text: "Change history" }));
      const hl = U.h("div", { class: "list" });
      const FIELDNAMES = { num: "Flight number", airline: "Airline", from: "Origin", to: "Destination", date: "Date", depTime: "Departure time", blockMin: "Block time", seat: "Seat", cancelled: "Cancelled flag", bookingRef: "Booking ref", notes: "Notes", travelerIds: "Travelers" };
      const fmtv = (x) => { let s = typeof x === "object" ? JSON.stringify(x) : String(x); if (s.length > 28) s = s.slice(0, 27) + "…"; return s || "—"; };
      f.history.slice(-10).reverse().forEach((h) => {
        hl.appendChild(U.h("div", { class: "row" }, [
          U.h("div", { class: "grow" }, [U.h("div", { class: "label", style: { fontSize: "15px" }, text: FIELDNAMES[h.field] || h.field }), U.h("div", { class: "caption", text: `${fmtv(h.from)} → ${fmtv(h.to)}` })]),
          U.h("div", { class: "value small", text: timeAgo(h.ts) }),
        ]));
      });
      v.appendChild(hl);
    }

    // delete
    const del = U.h("div", { class: "list" });
    const delRow = U.h("div", { class: "row tappable", style: { justifyContent: "center", color: "#ff3b30", fontWeight: "620" }, text: "Remove from my trips" });
    delRow.addEventListener("click", () => { if (confirm(`Remove ${Engine.flightTitle(f)} (${f.from}→${f.to})?`)) { Store.removeTrip(f.id); App.go(prevListRoute()); } });
    del.appendChild(delRow);
    v.appendChild(del);
  }

  function shareFlight(f) {
    // sanitized snapshot — never includes booking refs, seats or private notes
    const txt = Journal.snapshot(f);
    if (navigator.share) { navigator.share({ title: Engine.flightTitle(f), text: txt }).catch(() => {}); return; }
    copyText(txt);
  }

  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(t).then(() => toast("Copied to clipboard")).catch(() => fallbackCopy(t)); }
    else fallbackCopy(t);
  }
  function fallbackCopy(t) {
    const ta = U.h("textarea", { style: { position: "fixed", opacity: "0" } }); ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast("Copied to clipboard"); } catch (e) { toast("Copy failed"); }
    ta.remove();
  }

  /* ================= ALERTS ================= */
  function renderAlerts() {
    const unread = Store.unreadCount();
    setHeader("Alerts", unread ? `${unread} unread` : "All caught up", null);
    const v = fresh();
    // permission banner
    if ("Notification" in window && Notification.permission === "default") {
      const banner = U.h("div", { class: "card", style: { padding: "14px 16px" } }, [
        U.h("div", { style: { fontWeight: "680", marginBottom: "3px" }, text: "Get device alerts" }),
        U.h("div", { class: "muted small", text: "Allow notifications to be pinged when boarding starts, flights depart or land." }),
        U.h("div", { style: { marginTop: "10px", display: "flex", gap: "8px" } }, [
          (function () { const b = U.h("button", { class: "btn small primary", text: "Allow" }); b.addEventListener("click", async () => { const r = await Notify.requestPermission(); toast(r === "granted" ? "Notifications enabled 🔔" : "Not allowed — in-app alerts still work"); render(); }); return b; })(),
        ]),
      ]);
      v.appendChild(banner);
    }
    if (!Store.settings.notifications) {
      v.appendChild(U.h("div", { class: "conn-card warn", text: "🔕 Notifications are muted in Settings — alerts are still logged here." }));
    }

    const notes = Store.notesList();
    if (!notes.length) { v.appendChild(emptyState("🔔", "No alerts yet", "Boarding calls, delay warnings and landing notices for your flights will appear here.")); return; }
    const list = U.h("div", { class: "list" });
    const icons = { boarding: ["🎫", "var(--boarding)"], departed: ["🛫", "var(--enroute)"], landed: ["🛬", "var(--ontime)"], delay: ["⏰", "var(--delayed)"], cancelled: ["❌", "var(--canceled)"], misconnect: ["🔗", "var(--canceled)"] };
    notes.forEach((nt) => {
      const ic = icons[nt.type] || ["🔔", "var(--accent)"];
      const item = U.h("div", { class: "alert-item tappable" }, [
        U.h("div", { class: "alert-ic", style: { background: `color-mix(in srgb, ${ic[1]} 14%, transparent)` }, text: ic[0] }),
        U.h("div", { class: "grow" }, [
          U.h("div", { class: "alert-title", text: nt.title }),
          U.h("div", { class: "alert-body", text: nt.body }),
          U.h("div", { class: "alert-time", text: timeAgo(nt.ts) }),
        ]),
        !nt.read ? U.h("div", { class: "unread-dot" }) : null,
      ]);
      item.addEventListener("click", () => { nt.read = true; Store.save(); updateBadge(); render(); if (Store.getTrip(nt.tripId)) App.go("/trip/" + nt.tripId); });
      list.appendChild(item);
    });
    v.appendChild(list);
    const clr = U.h("button", { class: "btn block danger", text: "Clear all alerts" });
    clr.addEventListener("click", () => { if (confirm("Clear all alerts?")) { Store.clearNotes(); updateBadge(); render(); } });
    v.appendChild(clr);
  }

  function timeAgo(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return "just now";
    const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
    return `${Math.round(h / 24)} d ago`;
  }

  /* ================= SETTINGS ================= */
  function renderSettings() {
    setHeader("Settings", "100% local · no account, no network");
    const v = fresh();
    const s = Store.settings;

    // appearance
    v.appendChild(U.h("div", { class: "section-title", text: "Appearance" }));
    const appCard = U.h("div", { class: "list" });
    const themeRow = U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "Theme" }), segControl([["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]], s.theme, (v2) => { Store.setSetting("theme", v2); applyTheme(); })]);
    const clockRow = U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "24-hour clock" }), switchControl(s.clock24, (on) => { Store.setSetting("clock24", on); render(); })]);
    appCard.appendChild(themeRow); appCard.appendChild(clockRow);
    v.appendChild(appCard);

    // notifications
    v.appendChild(U.h("div", { class: "section-title", text: "Notifications" }));
    const nCard = U.h("div", { class: "list" });
    nCard.appendChild(U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "Flight alerts" }), switchControl(s.notifications, (on) => { Store.setSetting("notifications", on); })]));
    const permRow = U.h("div", { class: "row tappable" }, [
      U.h("div", { class: "grow label", text: "Device permission" }),
      U.h("div", { class: "value", text: Notify.permission() === "granted" ? "Granted ✓" : Notify.permission() === "unsupported" ? "Unsupported" : "Not granted" }),
    ]);
    permRow.addEventListener("click", async () => { const r = await Notify.requestPermission(); toast(r === "granted" ? "Device notifications enabled 🔔" : "Choose this browser's site settings to allow"); renderSettingsBadgeless(); });
    nCard.appendChild(permRow);
    v.appendChild(nCard);

    // live data
    v.appendChild(U.h("div", { class: "section-title", text: "Live data (optional)" }));
    const lCard = U.h("div", { class: "list" });
    const liveStatusEl = U.h("div", { class: "value small", text: "checking…" });
    lCard.appendChild(U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "Real aircraft positions" }), switchControl(s.livePositions, (on) => { Store.setSetting("livePositions", on); if (on) Live.resetProbe(); renderSettingsLiveStatus(liveStatusEl); })]));
    lCard.appendChild(U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "Provider status" }), liveStatusEl]));
    v.appendChild(lCard);
    v.appendChild(U.h("div", { class: "muted small", style: { margin: "-8px 6px 4px" }, text: "Overlays the real position, altitude & speed of the plane flying your flight (adsb.lol — free, no key). Needs `python server.py` for the proxy. Only callsigns of flights you view are fetched." }));
    renderSettingsLiveStatus(liveStatusEl);

    // time machine
    v.appendChild(U.h("div", { class: "section-title", text: "Time Machine — preview future states" }));
    const tm = U.h("div", { class: "list" });
    const offsetH = Math.round((s.timeOffsetMs || 0) / U.HOUR);
    const valEl = U.h("b", { text: s.timeOffsetMs ? `+${(s.timeOffsetMs / U.HOUR).toFixed(1)} h` : "Live (now)" });
    const slider = U.h("input", { type: "range", min: "-48", max: "96", step: "0.5", value: String(offsetH), style: { flex: "1", accentColor: "var(--accent)" } });
    slider.addEventListener("input", () => { Store.setOffset(parseFloat(slider.value) * U.HOUR); valEl.textContent = parseFloat(slider.value) ? `+${parseFloat(slider.value)} h` : "Live (now)"; scheduleRender(); });
    const tmRow = U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: "Simulated time" }), valEl]);
    const tmSliderRow = U.h("div", { class: "row" }, [slider]);
    const resetTm = U.h("div", { class: "row tappable", style: { color: "var(--accent)", fontWeight: "620", justifyContent: "center" }, text: "Back to live time" });
    resetTm.addEventListener("click", () => { Store.setOffset(0); render(); });
    tm.appendChild(tmRow); tm.appendChild(tmSliderRow); if (s.timeOffsetMs) tm.appendChild(resetTm);
    v.appendChild(tm);

    // data
    v.appendChild(U.h("div", { class: "section-title", text: "Your data" }));
    const jCard = U.h("div", { class: "list" });
    jCard.appendChild(navCard("🛂", "Flight Passport", "Journal stats & exportable card", () => App.go("/passport")));
    jCard.appendChild(navCard("👥", "Travelers & groups", "Who's flying along (private)", () => openTravelersSheet()));
    jCard.appendChild(navCard("🛩️", "Custom airports", "Add airfields missing from the database", () => openCustomAirportsSheet()));
    jCard.appendChild(navCard("🗒️", "Data sources & credits", "Where every piece of data comes from", () => openSourcesSheet()));
    v.appendChild(jCard);

    const dCard = U.h("div", { class: "list" });
    dCard.appendChild(navCard("⬆️", "Export trips…", "JSON · CSV · Calendar (.ics) · itinerary text", () => openExportSheet()));
    dCard.appendChild(navCard("⬇️", "Import from CSV or JSON…", "With preview & duplicate detection", () => openImportSheet()));
    const resetRow = rowBtn("Delete all data…", () => { if (confirm("This removes ALL trips and alerts on this device. Continue?")) { Store.resetAll(); location.hash = "#/today"; applyTheme(); render(); } }, true);
    dCard.appendChild(resetRow);
    v.appendChild(dCard);

    // about
    const aCard = U.h("div", { class: "list" });
    aCard.appendChild(infoRow("Version", "Flightkick 1.1 · offline build"));
    aCard.appendChild(infoRow("By", "Melior Industries"));
    aCard.appendChild(infoRow("Data", `${Object.keys(DBA.airports).toLocaleString()} airports · ${Object.keys(DBA.routesByAirline).length} airlines`));
    aCard.appendChild(infoRow("How it works", Store.settings.livePositions ? "FlightAware schedules & delays + live positions (adsb.lol) · simulated ops fill the gaps" : "Fully offline — status simulated on-device, no API keys"));
    v.appendChild(aCard);

    if (isStandalone()) {
      const tip = U.h("div", { class: "conn-card", text: "📱 Installed as an app. Updates apply when you next launch." });
      v.appendChild(tip);
    } else if (isIOS()) {
      v.appendChild(U.h("div", { class: "conn-card", html: "💡 <b>Install:</b> tap Share → “Add to Home Screen” for the full-screen app experience." }));
    }
  }
  function renderSettingsBadgeless() { if (currentRoute === "/settings") render(); }

  async function renderSettingsLiveStatus(el) {
    if (!el) return;
    const ok = await Live.probe();
    el.textContent = !Store.settings.livePositions ? "Off" : ok ? "Connected · adsb.lol via local proxy ✓" : "Needs `python server.py` (file:// mode has live off)";
    el.style.color = ok && Store.settings.livePositions ? "var(--ontime)" : "var(--text-2)";
  }

  function rowBtn(label, fn, danger) {
    const r = U.h("div", { class: "row tappable" }, [U.h("div", { class: "grow label", text: label, style: danger ? { color: "#ff3b30" } : null })]);
    r.addEventListener("click", fn); return r;
  }
  function infoRow(label, value) {
    return U.h("div", { class: "row" }, [U.h("div", { class: "grow label", text: label }), U.h("div", { class: "value small", style: { maxWidth: "58%", textAlign: "right" }, text: value })]);
  }

  function switchControl(on, onChange) {
    const inp = U.h("input", { type: "checkbox" }); inp.checked = !!on;
    const sw = U.h("span", { class: "switch" }, [inp, U.h("span", { class: "track" }), U.h("span", { class: "knob" })]);
    inp.addEventListener("change", () => { onChange(inp.checked); U.vibrate(8); });
    return sw;
  }
  function segControl(options, value, onChange) {
    const seg = U.h("div", { class: "seg", style: { margin: "0", width: "62%" } });
    options.forEach(([v, label]) => {
      const b = U.h("button", { class: v === value ? "on" : "", text: label, type: "button" });
      b.addEventListener("click", () => { seg.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); onChange(v); U.vibrate(6); });
      seg.appendChild(b);
    });
    return seg;
  }

  /* ================= ADD FLIGHT (sheet) ================= */
  let sheetCleanup = null;
  let sheetGen = 0; // invalidates pending teardown timers when a new sheet opens
  function openSheet(title, buildBody) {
    if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
    const root = U.$("#sheet-root");
    root.classList.remove("sheet-open");
    root.innerHTML = "";
    sheetGen++;
    const back = U.h("div", { class: "sheet-backdrop" });
    const sheet = U.h("div", { class: "sheet", role: "dialog", "aria-modal": "true" });
    const body = U.h("div", { class: "sheet-body" });
    sheet.appendChild(U.h("div", { class: "sheet-grabber" }));
    const head = U.h("div", { class: "sheet-head" }, [U.h("h2", { text: title }), (function () { const x = U.h("button", { class: "btn small", text: "Done", style: { background: "transparent", color: "var(--accent)" } }); x.addEventListener("click", closeSheet); return x; })()]);
    sheet.appendChild(head); sheet.appendChild(body);
    root.appendChild(back); root.appendChild(sheet);
    back.addEventListener("click", closeSheet);
    // drag-to-dismiss (iOS feel)
    let startY = null, curY = 0;
    const grab = sheet.firstChild;
    grab.addEventListener("touchstart", (e) => { startY = e.touches[0].clientY; }, { passive: true });
    grab.addEventListener("touchmove", (e) => { if (startY == null) return; curY = Math.max(0, e.touches[0].clientY - startY); sheet.style.transition = "none"; sheet.style.transform = `translate(-50%, ${curY}px)`; }, { passive: true });
    grab.addEventListener("touchend", () => { sheet.style.transition = ""; if (curY > 120) closeSheet(); else sheet.style.transform = ""; curY = 0; startY = null; });
    requestAnimationFrame(() => root.classList.add("sheet-open"));
    buildBody(body);
    U.vibrate(12);
  }
  function closeSheet() {
    const root = U.$("#sheet-root");
    if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
    root.classList.remove("sheet-open");
    const gen = ++sheetGen;
    setTimeout(() => { if (gen === sheetGen && !root.classList.contains("sheet-open")) root.innerHTML = ""; }, 340);
  }

  // airport picker field: returns element; calls onPick(airportCode)
  function airportField(label, placeholder, onPick, initialCode) {
    const initial = DBA.airport(initialCode);
    const input = U.h("input", { type: "search", placeholder, autocomplete: "off", autocapitalize: "characters", spellcheck: "false", value: initial ? `${initial.iata} · ${initial.city}` : "" });
    const results = U.h("div", { class: "ac-list", hidden: true });
    const wrap = U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [U.h("label", { text: label }), input]), results]);
    let pickedCode = initial ? initial.iata : null;
    function show(q) {
      const list = DBA.searchAirports(q, 7);
      results.innerHTML = "";
      results.hidden = !list.length || (!q && !pickedCode);
      list.forEach((ap) => {
        const it = U.h("div", { class: "ac-item" }, [
          U.h("span", { class: "ac-code", text: ap.iata }),
          U.h("div", { style: { minWidth: 0 } }, [U.h("div", { class: "ac-name", text: ap.name }), U.h("div", { class: "ac-sub", text: `${ap.city}, ${ap.country}` })]),
        ]);
        it.addEventListener("click", () => {
          pickedCode = ap.iata; input.value = `${ap.iata} · ${ap.city}`; results.hidden = true; U.vibrate(8); onPick(ap.iata);
        });
        results.appendChild(it);
      });
    }
    input.addEventListener("input", () => { pickedCode = null; show(input.value.trim()); });
    input.addEventListener("focus", () => show(input.value.trim()));
    return { el: wrap, code: () => pickedCode, input };
  }

  function openAddSheet(prefill) {
    prefill = prefill || {};
    openSheet("Add Flight", (body) => {
      const state = {
        mode: "route", from: prefill.from || null, to: prefill.to || null,
        ident: prefill.ident || "", date: U.localKey(Store.now()),
        selected: null, request: 0, view: { status: "idle" },
      };

      body.appendChild(segControl([["route", "By route"], ["number", "By flight number"]], state.mode, (m) => {
        state.mode = m; state.selected = null; state.request++; draw();
      }));

      const dateInput = U.h("input", { type: "date", value: state.date, min: "2015-01-01", max: "2035-12-31" });
      dateInput.addEventListener("change", () => {
        state.date = dateInput.value;
        state.selected = null;
        if (!state.date) { state.request++; setView({ status: "error", message: "Choose a valid date first." }); renderSave(); return; }
        loadCurrent();
      });
      body.appendChild(U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [U.h("label", { text: "Date" }), dateInput])]));

      const formHost = U.h("div");
      const optionsHost = U.h("div");
      body.appendChild(formHost); body.appendChild(optionsHost);
      const save = U.h("button", { class: "btn primary block", text: "Add to My Trips" });
      save.addEventListener("click", () => {
        if (!state.selected) { toast("Choose a flight option first"); return; }
        const f = Store.addTrip(Object.assign({}, state.selected));
        closeSheet(); render(); App.go("/trip/" + f.id);
        toast(`${Engine.flightTitle(f)} added ✈️`);
      });
      body.appendChild(U.h("div", { style: { marginTop: "10px" } }, [save]));

      function renderSave() { save.disabled = !state.selected; save.style.opacity = state.selected ? "1" : ".55"; }

      function setView(view) {
        state.view = view; state.selected = null; renderOptions(); renderSave();
      }

      function idle(message) {
        setView({ status: "idle", message: message || "Choose a route and date to see operating flights." });
      }

      function optionButton(f) {
        const apO = DBA.airport(f.from), apD = DBA.airport(f.to);
        const dep = apO ? timeIn(new Date(f.depEpoch), apO.tz) : "—";
        const arr = apD ? timeIn(new Date(f.arrEpoch), apD.tz) : "—";
        const on = state.selected === f;
        const button = U.h("button", { class: "schedule-option" + (on ? " selected" : ""), type: "button" });
        button.appendChild(U.h("div", { class: "schedule-option-top" }, [
          U.h("span", { class: "schedule-flight", text: `${Engine.flightTitle(f)} · ${DBA.airlineName(f.airline)}` }),
          U.h("span", { class: "schedule-times", text: `${dep} → ${arr}` }),
        ]));
        button.appendChild(U.h("div", { class: "schedule-option-meta", text: `${f.from} → ${f.to} · ${U.fmtDur(f.blockMin)}${f.equip ? " · " + f.equip : ""}` }));
        if (on) button.appendChild(U.h("div", { class: "schedule-selected", text: "✓ Selected" }));
        button.addEventListener("click", () => { state.selected = f; U.vibrate(6); renderOptions(); renderSave(); });
        return button;
      }

      function sourceCard(view) {
        const card = U.h("div", { class: "schedule-source real" });
        card.appendChild(U.h("div", { class: "schedule-source-title", text: "FlightAware scheduled flights" }));
        card.appendChild(U.h("div", { class: "schedule-source-sub", text: `Operating flights for the selected date · via ${view.relay || "Wondel (unofficial relay)"}` }));
        if (view.routeUrl) card.appendChild(U.h("a", { href: view.routeUrl, target: "_blank", rel: "noopener noreferrer", text: "View source ↗", style: { color: "var(--accent)", fontSize: "12px", marginTop: "5px", display: "inline-block" } }));
        return card;
      }

      function renderOptions() {
        optionsHost.innerHTML = "";
        const v = state.view || { status: "idle" };
        if (v.status === "idle") {
          optionsHost.appendChild(U.h("div", { class: "muted small schedule-help", text: v.message || "Choose a route and date to see operating flights." }));
          return;
        }
        if (v.status === "loading") {
          optionsHost.appendChild(U.h("div", { class: "conn-card", text: v.message || "Finding flights…" }));
          return;
        }
        if (v.status === "error") {
          optionsHost.appendChild(U.h("div", { class: "conn-card warn", text: v.message || "Schedule unavailable." }));
          return;
        }
        if (v.status === "empty") {
          optionsHost.appendChild(U.h("div", { class: "conn-card", text: v.message || "No operating flights found for this date." }));
          return;
        }
        optionsHost.appendChild(sourceCard(v));
        if (v.message) optionsHost.appendChild(U.h("div", { class: "muted small schedule-help", text: v.message }));
        const list = U.h("div", { class: "schedule-list" });
        v.options.forEach((f) => list.appendChild(optionButton(f)));
        optionsHost.appendChild(list);
      }

      function loadCurrent() {
        const token = ++state.request;
        state.selected = null;
        if (state.mode === "route") {
          if (!state.from || !state.to) { idle("Choose both airports to see flights for this date."); return; }
          if (state.from === state.to) { setView({ status: "error", message: "Origin and destination must be different." }); return; }
          setView({ status: "loading", message: `Finding operating flights from ${state.from} to ${state.to} on ${state.date}…` });
          Schedule.route(state.from, state.to, state.date).then((result) => {
            if (token !== state.request) return;
            if (!result.ok) { setView({ status: "error", message: result.error }); return; }
            setView(result.flights.length ? {
              status: "real", options: result.flights, source: result.source,
              relay: result.relay, fetchedAt: result.fetchedAt,
              routeUrl: result.routeUrl,
            } : {
              status: "empty",
              message: `FlightAware has no operating flights for ${state.from} → ${state.to} on ${state.date}. Try another date — Flightkick only ever shows real scheduled flights.`,
            });
          });
        } else {
          if (!state.ident) { idle("Enter a full flight number, such as BA207 or UA1149."); return; }
          if (!Schedule.parseIdent(state.ident)) {
            setView({ status: "error", message: "Enter the airline code and number together, such as BA207." });
            return;
          }
          setView({ status: "loading", message: `Finding ${state.ident} on ${state.date}…` });
          Schedule.flight(state.ident, state.date).then((result) => {
            if (token !== state.request) return;
            if (!result.ok) { setView({ status: "error", message: result.error }); return; }
            setView(result.flights.length ? {
              status: "real", options: result.flights, source: result.source,
              relay: result.relay, fetchedAt: result.fetchedAt,
              routeUrl: result.routeUrl,
            } : {
              status: "empty",
              message: `No ${state.ident} operation was found for ${state.date}. Try another date — Flightkick only ever shows real scheduled flights.`,
            });
          });
        }
        renderSave();
      }

      function draw() {
        formHost.innerHTML = ""; optionsHost.innerHTML = ""; state.selected = null;
        if (state.mode === "route") {
          const fF = airportField("From", "Airport or city…", (c) => { state.from = c; state.selected = null; loadCurrent(); }, state.from);
          const tF = airportField("To", "Airport or city…", (c) => { state.to = c; state.selected = null; loadCurrent(); }, state.to);
          fF.input.addEventListener("input", () => { state.from = null; idle("Choose both airports to see flights for this date."); });
          tF.input.addEventListener("input", () => { state.to = null; idle("Choose both airports to see flights for this date."); });
          formHost.appendChild(fF.el); formHost.appendChild(tF.el);
          idle(state.from && state.to ? `Loading flights for ${state.from} → ${state.to}…` : "Choose both airports to see flights for this date.");
          if (state.from && state.to) loadCurrent();
        } else {
          const input = U.h("input", { type: "text", placeholder: "e.g. BA207 or UA1149", autocapitalize: "characters", inputmode: "text", value: state.ident, maxlength: "10" });
          input.addEventListener("input", () => {
            state.ident = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
            input.value = state.ident; state.selected = null; idle("Enter a full flight number and press Find flight.");
          });
          input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); loadCurrent(); } });
          const find = U.h("button", { class: "btn small", text: "Find flight", type: "button" });
          find.addEventListener("click", loadCurrent);
          formHost.appendChild(U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [U.h("label", { text: "Flight number" }), input])]));
          formHost.appendChild(U.h("div", { style: { margin: "-4px 4px 12px" } }, [find]));
          idle("Enter a full flight number, such as BA207 or UA1149.");
        }
        renderOptions(); renderSave();
      }

      draw();
    });
  }

  function openEditSheet(f) {
    openSheet("Edit Flight", (body) => {
      const numF = U.h("div", { class: "field" }, [
        U.h("div", { class: "frow" }, [U.h("label", { text: "Number" }), mkInput(f.num, "num")]),
        U.h("div", { class: "frow" }, [U.h("label", { text: "Airline" }), mkInput(f.airline, "airline")]),
      ]);
      const routeF = U.h("div", { class: "field" }, [
        U.h("div", { class: "frow" }, [U.h("label", { text: "From" }), mkInput(f.from, "from")]),
        U.h("div", { class: "frow" }, [U.h("label", { text: "To" }), mkInput(f.to, "to")]),
      ]);
      const schedF = U.h("div", { class: "field" }, [
        U.h("div", { class: "frow" }, [U.h("label", { text: "Date" }), (function () { const i2 = U.h("input", { type: "date", value: f.date }); i2.addEventListener("change", () => patch({ date: i2.value })); return i2; })()]),
        U.h("div", { class: "frow" }, [U.h("label", { text: "Block" }), (function () { const i2 = U.h("input", { type: "number", min: "30", max: "1400", value: f.blockMin || "", placeholder: "auto (min)" }); i2.addEventListener("change", () => patch({ blockMin: parseInt(i2.value, 10) || 0 })); return i2; })(), U.h("span", { class: "muted small", text: "min" })]),
      ]);
      function patch(p2) { Store.updateTrip(f.id, p2); render(); toast("Updated"); }

      const csF = U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [
        U.h("label", { text: "Callsign" }),
        (function () { const i2 = U.h("input", { type: "text", value: f.callsign || "", placeholder: "e.g. BAW207 — live tracking", autocapitalize: "characters", maxlength: "10" }); i2.addEventListener("change", () => { const v2 = i2.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); i2.value = v2; patch({ callsign: v2 }); }); return i2; })(),
      ])]);

      const bookF = U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [
        U.h("label", { text: "Booking" }),
        (function () { const i2 = U.h("input", { type: "text", value: f.bookingRef || "", placeholder: "record locator (private)", autocapitalize: "characters", maxlength: "10" }); i2.addEventListener("change", () => { const v2 = i2.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10); i2.value = v2; patch({ bookingRef: v2 }); }); return i2; })(),
      ])]);

      const notesF = U.h("div", { class: "field" }, [U.h("div", { class: "frow", style: { alignItems: "flex-start", padding: "10px 14px" } }, [
        U.h("label", { text: "Notes", style: { paddingTop: "5px" } }),
        (function () { const ta = U.h("textarea", { rows: "3", placeholder: "private — never included in shares", style: { width: "100%", border: "0", outline: "0", background: "transparent", color: "var(--text)", fontSize: "15.5px", resize: "none", fontFamily: "inherit" } }); ta.value = f.notes || ""; ta.addEventListener("change", () => patch({ notes: ta.value })); return ta; })(),
      ])]);

      const travF = U.h("div");
      (function () {
        const trs = Store.travelers();
        if (!trs.length) return;
        travF.appendChild(U.h("div", { class: "muted small", style: { margin: "0 4px 6px" }, text: "Travelers on this flight" }));
        const chips = U.h("div", { style: { display: "flex", gap: "7px", flexWrap: "wrap", marginBottom: "12px" } });
        trs.forEach((t) => {
          const on = (f.travelerIds || []).includes(t.id);
          let sel = on;
          const paint = () => { ch.style.background = sel ? t.color : "var(--card)"; ch.style.color = sel ? "#fff" : "var(--text-2)"; };
          const ch = U.h("button", { class: "chip", type: "button", style: { padding: "8px 12px", border: "none", cursor: "pointer" }, text: t.name });
          paint();
          ch.addEventListener("click", () => {
            const ids = new Set(f.travelerIds || []);
            ids.has(t.id) ? ids.delete(t.id) : ids.add(t.id);
            sel = !sel; paint(); U.vibrate(6);
            patch({ travelerIds: Array.from(ids) });
          });
          chips.appendChild(ch);
        });
        travF.appendChild(chips);
      })();

      body.appendChild(numF); body.appendChild(routeF); body.appendChild(schedF); body.appendChild(csF); body.appendChild(bookF); body.appendChild(notesF); body.appendChild(travF);
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "-4px 4px 10px" }, text: "Changing the flight number, route or date clears the old tracker schedule and shows clearly-labelled estimated times until you choose a new dated flight. Gates, aircraft and delays are simulated. Booking refs & notes stay on this device and are excluded from shared snapshots." }));

      function mkInput(val, key) {
        const i2 = U.h("input", { type: "text", value: val || "", autocapitalize: "characters" });
        i2.addEventListener("change", () => {
          let v2 = i2.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, key === "num" ? 4 : 3);
          i2.value = v2; patch(key === "airline" || key === "from" || key === "to" ? { [key]: v2 } : { num: v2 });
        });
        return i2;
      }
    });
  }

  /* ================= FLIGHT PASSPORT ================= */
  function renderPassport() {
    const stats = Journal.passportStats(Store.trips(), now());
    setHeader("Flight Passport", stats.flights ? `${stats.flights} completed flight${stats.flights > 1 ? "s" : ""}` : null, "/trips");
    const v = fresh();
    if (!stats.flights) {
      v.appendChild(emptyState("🛂", "Your passport is empty", "Completed flights build your journal: distance flown, airports and countries visited, airline stats and an exportable card."));
      return;
    }

    const tile = (val, label) => { const d = U.h("div", { class: "stat" }); d.appendChild(U.h("b", { style: { fontSize: "24px" }, text: val })); d.appendChild(U.h("span", { text: label })); return d; };
    const card1 = U.h("div", { class: "card", style: { padding: "8px 6px" } });
    const r1 = U.h("div", { class: "stats" }, [tile(String(stats.flights), "Flights"), tile(Math.round(stats.km).toLocaleString(), "Kilometres"), tile(String(Math.round(stats.hours)), "Hours flown")]);
    const r2 = U.h("div", { class: "stats" }, [tile(String(stats.airports.size), "Airports"), tile(String(stats.countries.size), "Countries"), tile(stats.firstDate ? new Date(stats.firstDate).getFullYear() + "–" : "—", "Since")]);
    card1.appendChild(r1); card1.appendChild(r2);
    v.appendChild(card1);

    if (stats.longest) {
      const lc = U.h("div", { class: "list" });
      lc.appendChild(U.h("div", { class: "row" }, [U.h("span", { text: "📏", style: { fontSize: "20px" } }), U.h("div", { class: "grow" }, [U.h("div", { class: "label", text: `Longest flight · ${stats.longest.label}` }), U.h("div", { class: "caption", text: `${stats.longest.flight} · ${stats.longest.km.toLocaleString()} km` })])]));
      v.appendChild(lc);
    }

    if (stats.airlineList.length) {
      v.appendChild(U.h("div", { class: "section-title", text: "Airlines" }));
      const ac = U.h("div", { class: "list" });
      const max = stats.airlineList[0][1];
      stats.airlineList.slice(0, 8).forEach(([code, n]) => {
        const bar = U.h("div", { style: { height: "6px", borderRadius: "3px", background: "var(--accent)", width: Math.max(6, (n / max) * 100) + "%", marginTop: "5px" } });
        ac.appendChild(U.h("div", { class: "row", style: { display: "block" } }, [
          U.h("div", { style: { display: "flex", gap: "8px", alignItems: "baseline" } }, [
            U.h("span", { class: "label", style: { fontSize: "15px", flex: "1" }, text: DBA.airlineName(code) }),
            U.h("b", { class: "mono", text: String(n) }),
          ]), bar,
        ]));
      });
      v.appendChild(ac);
    }

    const chipsCard = (title, items) => {
      if (!items.length) return null;
      const c = U.h("div", { class: "card", style: { padding: "14px 16px" } });
      c.appendChild(U.h("div", { style: { fontWeight: "700", fontSize: "15px", marginBottom: "8px" }, text: title }));
      const wrap = U.h("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" } });
      items.forEach((x) => wrap.appendChild(U.h("span", { class: "chip gate", text: x })));
      c.appendChild(wrap);
      return c;
    };
    const cc = chipsCard(`Countries visited (${stats.countries.size})`, Array.from(stats.countries).sort());
    if (cc) v.appendChild(cc);
    const acp = chipsCard(`Airports visited (${stats.airports.size})`, Array.from(stats.airports).sort().slice(0, 60));
    if (acp) v.appendChild(acp);

    const btns = U.h("div", { class: "btn-row" });
    const pngBtn = U.h("button", { class: "btn primary block", text: "Export passport card (PNG)" });
    pngBtn.addEventListener("click", () => { Journal.exportPassportPNG(stats); toast("Passport card saved 📇"); });
    btns.appendChild(pngBtn);
    v.appendChild(btns);
  }

  /* ================= EXPORT / IMPORT ================= */
  function openExportSheet() {
    openSheet("Export Trips", (body) => {
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "-2px 4px 10px" }, text: `All ${Store.trips().length} flights export to a file you own. Booking refs & notes are included in JSON/CSV (your data) but never in shared snapshots.` }));
      const stamp = U.localKey(new Date());
      const list = U.h("div", { class: "list" });
      const mkRow = (emoji, label, sub, fn) => {
        const r = U.h("div", { class: "row tappable" }, [U.h("span", { text: emoji, style: { fontSize: "20px" } }), U.h("div", { class: "grow" }, [U.h("div", { class: "label", text: label }), U.h("div", { class: "caption", text: sub })])]);
        r.addEventListener("click", () => { fn(); toast(`${label} downloaded`); });
        return r;
      };
      list.appendChild(mkRow("🧾", "JSON file", "Full backup — re-importable, includes notes", () => U.download(`flightkick-trips-${stamp}.json`, Store.exportJSON())));
      list.appendChild(mkRow("📊", "CSV spreadsheet", "airline, num, from, to, date + live status columns", () => U.download(`flightkick-trips-${stamp}.csv`, Journal.tripsToCSV(Store.trips()))));
      list.appendChild(mkRow("📅", "Calendar (.ics)", "One event per flight with times in UTC", () => U.download(`flightkick-trips-${stamp}.ics`, Journal.tripsToICS(Store.trips()))));
      list.appendChild(mkRow("📝", "Itinerary text", "Human-readable summary for email or chat", () => U.download(`flightkick-itinerary-${stamp}.txt`, Journal.itineraryText(Store.trips()))));
      body.appendChild(list);
    });
  }

  function openImportSheet() {
    openSheet("Import Trips", (body) => {
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "-2px 4px 10px" }, text: "Flightkick JSON export or CSV with headers: airline, num, from, to, date [, depTime, seat, bookingRef]. Duplicates are detected and skipped." }));
      let rows = null;

      const preview = U.h("div");
      const impBtn = U.h("button", { class: "btn primary block", text: "Import", style: { opacity: ".45" } });
      impBtn.disabled = true;

      function parseRows(text, name) {
        let list;
        if (/\.json$/i.test(name) || /^\s*[{[]/.test(text)) {
          const d = JSON.parse(text);
          if (!d || !Array.isArray(d.trips)) throw new Error("Not a Flightkick JSON export");
          list = d.trips.map((t) => {
            const row = {
              airline: String(t.airline || "").toUpperCase().slice(0, 2),
              num: String(t.num || "1").toUpperCase(), from: String(t.from || "").toUpperCase(),
              to: String(t.to || "").toUpperCase(), date: t.date, depTime: t.depTime || "",
              blockMin: t.blockMin || "", seat: (t.seat || "").toUpperCase(),
              bookingRef: (t.bookingRef || "").toUpperCase(), notes: t.notes || "",
              cancelled: t.cancelled === true,
            };
            // A full Flightkick JSON backup must retain dated tracker schedules. CSV
            // imports still use the older, explicitly simulated representation.
            Object.assign(row, Store.cleanScheduleMetadata(t));
            return row;
          }).filter((t) => /^[A-Z0-9]{3}$/.test(t.from) && /^[A-Z0-9]{3}$/.test(t.to) && /^\d{4}-\d{2}-\d{2}$/.test(t.date));
        } else list = Journal.parseCSV(text);
        if (!list.length) throw new Error("No valid flight rows found");
        return list;
      }

      function drawPreview() {
        preview.innerHTML = "";
        if (!rows) return;
        const keys = Store.existingKeys();
        const seen = new Set();
        let freshCount = 0;
        const listEl = U.h("div", { class: "list", style: { maxHeight: "240px", overflowY: "auto" } });
        rows.forEach((t) => {
          const k = Journal.dedupeKey(t);
          const dup = keys.has(k) || seen.has(k);
          seen.add(k); if (!dup) freshCount++;
          listEl.appendChild(U.h("div", { class: "row" }, [
            U.h("div", { class: "grow" }, [U.h("div", { class: "label", style: { fontSize: "15px" }, text: `${t.airline}${t.num} ${t.from} → ${t.to}` }), U.h("div", { class: "caption", text: t.date })]),
            U.h("span", { class: "chip " + (dup ? "arrived" : "boarding"), text: dup ? "Duplicate" : "New" }),
          ]));
        });
        preview.appendChild(listEl);
        impBtn.disabled = freshCount === 0;
        impBtn.style.opacity = freshCount ? "1" : ".45";
        impBtn.textContent = freshCount ? `Import ${freshCount} new flight${freshCount > 1 ? "s" : ""}` : "Nothing new to import";
      }

      const pick = U.h("button", { class: "btn block", text: "Choose file (.csv / .json)…" });
      pick.addEventListener("click", () => {
        const inp = U.h("input", { type: "file", accept: ".csv,.json,.txt,text/csv,application/json", style: { display: "none" } });
        inp.addEventListener("change", () => {
          const file = inp.files[0]; if (!file) return;
          const rd = new FileReader();
          rd.onload = () => {
            try { rows = parseRows(String(rd.result), file.name); drawPreview(); }
            catch (e) { rows = null; preview.innerHTML = ""; impBtn.disabled = true; impBtn.textContent = "Import"; impBtn.style.opacity = ".45"; toast("Couldn't parse: " + e.message); }
          };
          rd.readAsText(file);
        });
        document.body.appendChild(inp); inp.click(); setTimeout(() => inp.remove(), 900);
      });

      impBtn.addEventListener("click", () => {
        if (!rows) return;
        const keys = Store.existingKeys(); const seen = new Set(); let n = 0;
        rows.forEach((t) => { const k = Journal.dedupeKey(t); if (keys.has(k) || seen.has(k)) return; seen.add(k); Store.addTrip(Object.assign({ travelerIds: [] }, t)); n++; });
        closeSheet(); toast(`Imported ${n} flight${n > 1 ? "s" : ""}`); render();
      });

      body.appendChild(pick);
      body.appendChild(U.h("div", { style: { height: "10px" } }));
      body.appendChild(preview);
      body.appendChild(impBtn);
    });
  }

  /* ================= TRAVELERS ================= */
  function openTravelersSheet() {
    openSheet("Travelers & Groups", (body) => {
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "-2px 4px 10px" }, text: "Group flights by who's coming along. Traveler names stay on this device and are never included in shared snapshots." }));

      const listHost = U.h("div");
      function draw() {
        listHost.innerHTML = "";
        const trs = Store.travelers();
        if (!trs.length) { listHost.appendChild(U.h("div", { class: "muted small", style: { margin: "4px 4px 10px" }, text: "No travelers yet — add a partner, family member or group below." })); return; }
        const l = U.h("div", { class: "list" });
        trs.forEach((t) => {
          const cnt = Store.trips().filter((f) => (f.travelerIds || []).includes(t.id)).length;
          l.appendChild(U.h("div", { class: "row" }, [
            U.h("i", { style: { width: "12px", height: "12px", borderRadius: "50%", background: t.color, flex: "none" } }),
            U.h("div", { class: "grow" }, [U.h("div", { class: "label", text: t.name }), U.h("div", { class: "caption", text: `${cnt} flight${cnt === 1 ? "" : "s"}` })]),
            (function () { const b = U.h("button", { class: "btn small danger", text: "Remove" }); b.addEventListener("click", () => { Store.removeTraveler(t.id); draw(); render(); }); return b; })(),
          ]));
        });
        listHost.appendChild(l);
      }

      const inp = U.h("input", { type: "text", placeholder: "Name or group…", maxlength: "24" });
      const addBtn = U.h("button", { class: "btn small primary", text: "Add" });
      const doAdd = () => { const t = Store.addTraveler(inp.value); if (t) { inp.value = ""; draw(); render(); toast(`${t.name} added`); } };
      addBtn.addEventListener("click", doAdd);
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") doAdd(); });

      body.appendChild(U.h("div", { class: "field" }, [U.h("div", { class: "frow" }, [inp, addBtn])]));
      body.appendChild(listHost);
    });
  }

  /* ================= CUSTOM AIRPORTS ================= */
  function openCustomAirportsSheet() {
    openSheet("Custom Airports", (body) => {
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "-2px 4px 10px" }, text: "Track airfields missing from the database — private strips, new or renamed airports. Coordinates in decimal degrees." }));

      const listHost = U.h("div");
      function draw() {
        listHost.innerHTML = "";
        const cas = Store.customAirports();
        if (!cas.length) { listHost.appendChild(U.h("div", { class: "muted small", style: { margin: "4px 4px 10px" }, text: "No custom airports yet." })); return; }
        const l = U.h("div", { class: "list" });
        cas.forEach((a) => {
          l.appendChild(U.h("div", { class: "row" }, [
            U.h("span", { class: "ac-code", text: a.iata }),
            U.h("div", { class: "grow" }, [U.h("div", { class: "label", style: { fontSize: "15px" }, text: a.name }), U.h("div", { class: "caption", text: `${a.city}, ${a.country} · ${a.lat.toFixed(2)}, ${a.lon.toFixed(2)}` })]),
            (function () { const b = U.h("button", { class: "btn small danger", text: "Remove" }); b.addEventListener("click", () => { Store.removeCustomAirport(a.iata); draw(); render(); }); return b; })(),
          ]));
        });
        listHost.appendChild(l);
      }

      const f = {};
      const mkRow = (label, ph, key) => U.h("div", { class: "frow" }, [U.h("label", { text: label }), (f[key] = U.h("input", { type: "text", placeholder: ph, autocapitalize: key === "code" || key === "name" ? "characters" : "off" }))]);
      const form = U.h("div", { class: "field" }, [
        mkRow("Code", "XYZ", "code"), mkRow("Name", "Somewhere Airfield", "name"),
        mkRow("City", "Somewhere", "city"), mkRow("Country", "USA", "country"),
        U.h("div", { class: "frow" }, [U.h("label", { text: "Latitude" }), (f.lat = U.h("input", { type: "number", step: "0.0001", placeholder: "47.396", inputmode: "decimal" }))]),
        U.h("div", { class: "frow" }, [U.h("label", { text: "Longitude" }), (f.lon = U.h("input", { type: "number", step: "0.0001", placeholder: "8.54", inputmode: "decimal" }))]),
      ]);
      const addBtn = U.h("button", { class: "btn primary block", text: "Add custom airport" });
      addBtn.addEventListener("click", () => {
        try {
          const a = Store.addCustomAirport({ iata: f.code.value, name: f.name.value, city: f.city.value, country: f.country.value, lat: f.lat.value, lon: f.lon.value });
          Object.values(f).forEach((i2) => (i2.value = ""));
          draw(); render(); toast(`${a.iata} added — searchable now`);
        } catch (e) { toast(e.message); }
      });

      body.appendChild(listHost);
      body.appendChild(form);
      body.appendChild(addBtn);
    });
  }

  /* ================= DATA SOURCES ================= */
  function srcRow(emoji, what, source, license, real) {
    return U.h("div", { class: "row", style: { alignItems: "flex-start" } }, [
      U.h("span", { text: emoji, style: { fontSize: "19px" } }),
      U.h("div", { class: "grow" }, [
        U.h("div", { class: "label", style: { fontSize: "15px" }, text: what }),
        U.h("div", { class: "caption", html: `${source}<br>${license}` }),
      ]),
      U.h("span", { class: "chip " + (real ? "boarding" : "arrived"), text: real ? "REAL" : "SIMULATED" }),
    ]);
  }

  function openSourcesSheet() {
    openSheet("Data Sources", (body) => {
      const list = U.h("div", { class: "list" });
      list.appendChild(srcRow("📡", "Live aircraft positions, altitude, speed, registration", '<a href="https://www.adsb.lol" target="_blank" rel="noopener">adsb.lol</a> — community ADS-B receiver network', "Free for non-commercial use with attribution · fetched only for flights you view, via local proxy", true));
      list.appendChild(srcRow("🛰", "Real flight routes (origin → destination of the actual aircraft)", '<a href="https://www.adsbdb.com" target="_blank" rel="noopener">adsbdb.com</a> — open aviation data API', "Free keyless API · attribution as shown", true));
      list.appendChild(srcRow("🗓️", "Dated operating schedules", '<a href="https://www.flightaware.com" target="_blank" rel="noopener">FlightAware</a> via Wondel (unofficial MCP relay)', "Personal/testing/research/demo use only under the relay terms · not an official keyless API · when the relay is unreachable nothing is listed — never invented flights", true));
      list.appendChild(srcRow("🗺️", "Airport & airline reference (6,072 airports, 983 carriers)", '<a href="https://openflights.org" target="_blank" rel="noopener">OpenFlights</a> open dataset', "ODC-By 1.0 — free to use with attribution", true));
      list.appendChild(srcRow("🌍", "World map geometry (offline SVG)", '<a href="https://github.com/johan/world.geo.json" target="_blank" rel="noopener">Natural Earth via world.geo.json</a>', "Public domain", true));
      list.appendChild(srcRow("🛂", "Gates, terminals, check-in desks, carousels, boarding times", "Real gates when the tracker publishes them; the rest generated on-device", "Delays and estimated times come from the tracker; gates and desks it does not broadcast are clearly-labeled (est.) placeholders, not real airport data", false));
      list.appendChild(srcRow("🚫", "Example, demo or fictional flights", "Removed by design", "Flightkick only ever lists flights you added from a real dated schedule — no samples, no invented positions, no fake aircraft in the sky", true));
      body.appendChild(list);
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "6px 4px" }, text: "Privacy: with Live data off (Settings), Flightkick makes zero network calls. With it on, only the callsigns of flights you are currently viewing are fetched — never your identity or trip list." }));
      body.appendChild(U.h("div", { class: "muted small", style: { margin: "2px 4px 6px" }, text: "Flightkick — built by Melior Industries." }));
    });
  }

  /* ================= router ================= */
  let lastListRoute = "/today";
  function prevListRoute() { return lastListRoute; }

  App.go = function (route, replace) {
    if (!route.startsWith("/")) route = "/" + route;
    const target = "#" + route;
    if (replace) history.replaceState(null, "", target); else location.hash = target;
    if (("#" + currentRoute) === target && !replace) render();
  };

  function parseRoute() {
    let h = (location.hash || "#/today").slice(1);
    return h || "/today";
  }

  function fresh() { viewEl.innerHTML = ""; return viewEl; }

  function render() {
    const route = parseRoute();
    if (activeWatch && !(route === "/today" || route.startsWith("/trip/"))) { activeWatch(); activeWatch = null; }
    currentRoute = route;
    if (route === "/today" || route === "/trips") lastListRoute = route;
    lastRenderAt = Date.now();
    setTabActive(route);
    updateBadge();
    try {
      if (route === "/today") renderToday();
      else if (route === "/trips") renderTrips();
      else if (route === "/alerts") renderAlerts();
      else if (route === "/settings") renderSettings();
      else if (route === "/passport") renderPassport();
      else if (route.startsWith("/trip/")) renderDetail(route.slice(6));
      else renderToday();
    } catch (e) {
      console.error(e);
      viewEl.innerHTML = "";
      viewEl.appendChild(emptyState("🛠️", "Something went sideways", String(e && e.message || e)));
    }
  }
  App.render = render;

  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    setTimeout(() => { renderQueued = false; if (!document.body.contains(document.activeElement) || document.activeElement === document.body) render(); }, 30);
  }

  /* ================= theme & PWA ================= */
  function applyTheme() {
    const t = Store.settings.theme;
    const dark = t === "dark" || (t === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#000000" : "#f2f2f7";
  }
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (Store.settings.theme === "auto") applyTheme(); });

  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
  function isStandalone() { return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true; }

  /* ================= boot ================= */
  App.start = function () {
    applyTheme();

    // merge user-defined airports into the reference index
    try { Store.customAirports().forEach((a) => DBA.registerCustomAirport(a)); } catch (e) {}

    // tab bar + add button
    U.$$("#tabbar .tab").forEach((t) => t.addEventListener("click", () => { if (t.dataset.route) { U.vibrate(6); App.go(t.dataset.route); } }));
    U.$("#btn-add").addEventListener("click", () => openAddSheet({}));

    window.addEventListener("hashchange", render);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeSheet();
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); openAddSheet({}); }
    });

    // service worker (skipped on file:// automatically)
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
    }

    render();

    // live tick: 1s clock updates (cheap re-render when safe), notification check every 20s
    setInterval(() => {
      if (document.hidden) return;
      const route = parseRoute();
      const editing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      const sheetOpen = U.$("#sheet-root").classList.contains("sheet-open");
      if (editing || sheetOpen) return;
      // re-render live views every ~2s, others every 30s
      const isLive = route === "/today" || route.startsWith("/trip/");
      const period = isLive ? 2000 : 30000;
      if (Date.now() - lastRenderAt >= period) render();
    }, 1000);

    setInterval(() => {
      const fired = Notify.check(Store.now());
      fired.forEach((n2, i) => setTimeout(() => toast(n2.title), i * 700));
      if (fired.length) { updateBadge(); render(); }
    }, 15000);

    // background live sweep: any of today's flights actually airborne lights up
    setInterval(() => { if (!document.hidden && window.Live) Live.pollToday(); }, 25e3);
    // operations sweep: today's tracker flights pick up real delays/gates over time
    setInterval(() => { if (!document.hidden && window.Live && window.Schedule) Live.opsSweep().catch(() => {}); }, 60e3);
    if (window.Live) Live.onOpsChanged = () => {
      const r = parseRoute();
      if (r === "/today" || r === "/trips" || r.startsWith("/trip/")) render();
    };
    setTimeout(() => { try { Live.watchToday(); } catch (e) {} }, 1800);
    setTimeout(resolvePlaceholderSchedules, 2500);

    // First run starts empty — Flightkick never seeds fictional flights. Older
    // versions left "demo" samples behind; purge them once, silently.
    Store.setSetting("onboarded", true);
    try {
      if (Store.demoTrips().length) { Store.clearDemoTrips(); render(); }
    } catch (e) { /* purge is best-effort */ }
  };

  // Flights saved while the schedule lookup was broken still carry placeholder
  // times. Give each one a single honest retry against the real dated schedule;
  // only an unambiguous match (same route, exactly one result) is applied.
  function resolvePlaceholderSchedules() {
    if (!window.Schedule) return;
    for (const f of Store.trips()) {
      if (f.simulated !== true) continue;
      const ident = String(f.airline || "") + String(f.num || "");
      if (!Schedule.parseIdent(ident)) continue;
      Schedule.flight(ident, f.date).then((res) => {
        if (!res.ok || res.flights.length !== 1) return;
        const opt = res.flights[0];
        if (opt.from !== f.from || opt.to !== f.to) return;
        const patch = Store.cleanScheduleMetadata(Object.assign({}, f, opt, {
          scheduleRelay: res.relay || "", scheduleFetchedAt: res.fetchedAt || new Date().toISOString(),
        }));
        if (patch.scheduleSource !== "flightaware") return;
        patch.blockMin = opt.blockMin || f.blockMin;
        Store.updateTrip(f.id, patch);
        render();
      }).catch(() => { /* stays honest with its labeled placeholder */ });
    }
  }

  document.addEventListener("DOMContentLoaded", App.start);
})();
