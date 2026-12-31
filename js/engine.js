/* Flightkick — flight operations engine (DOM-free).
 * Deterministic on-device ops for anything the network doesn't tell us: values
 * are derived from a seeded RNG keyed by airline + flight number + date, so
 * status is stable across reloads and devices. Real tracker schedules
 * (schedules from FlightAware) override every field they provide. */
(function () {
  const E = (window.Engine = {});
  const MIN = 60e3;

  /* ---------- schedule ---------- */
  // Stable base departure wall-clock for a flight number (5-min granularity)
  function baseDepMinutes(al, num) {
    const r = U.rngFor("dep:" + al + ":" + num);
    let m = 6 * 60 + Math.floor(r() * (21.5 * 60 - 6 * 60) / 5) * 5;
    // red-eye flavor for some long-haul style numbers
    if (r() < 0.08) m = 22 * 60 + Math.floor(r() * 100);
    return m % 1440;
  }

  function blockMinutes(distKm, equip) {
    const spd = Math.min(920, 640 + distKm * 0.55); // km/h avg incl climb
    let bm = (distKm / spd) * 60 + 38;              // + taxi/climb overhead
    if (/^A3[23]|^B73/.test(equip)) bm += 4;        // narrowbody on long routes is slower
    return Math.max(50, Math.round(bm / 5) * 5);
  }

  /* ---------- ops (per flight-date) ---------- */
  function opsSeed(flight) { return `ops:${flight.airline}:${flight.num}:${flight.from}${flight.to}:${flight.date}`; }

  // A tracker schedule supplies absolute instants; derive departure airport-local
  // wall times from them so every downstream zoned computation stays consistent.
  function schedAbs(s, f) {
    const dep = new Date(f.depEpoch);
    let arr = f.arrEpoch ? new Date(f.arrEpoch) : null;
    if (!arr || arr <= dep) {
      const dist = s.apO && s.apD ? Geo.haversineKm(s.apO.lat, s.apO.lon, s.apD.lat, s.apD.lon) : 900;
      arr = new Date(dep.getTime() + blockMinutes(dist, f.equip || "A320") * MIN);
    }
    const local = Geo.minutesInZone(dep, s.tzO);
    const localDate = new Date(dep.getTime() + (s.tzOOffset || 0));
    const y = localDate.getUTCFullYear(), mo = localDate.getUTCMonth() + 1, d = localDate.getUTCDate();
    return [dep, arr, Math.floor(local / 60), local % 60, `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`];
  }

  function buildOps(flight) {
    const key = opsSeed(flight);
    const r = U.rngFor(key + ":" + (flight.equip || "") + (flight.depTime || "") + (flight.scheduleSource || ""));
    const apO = DBA.airport(flight.from), apD = DBA.airport(flight.to);
    const tzO = (apO && apO.tz) || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const tzD = (apD && apD.tz) || tzO;

    // route & aircraft
    const distKm = apO && apD ? Geo.haversineKm(apO.lat, apO.lon, apD.lat, apD.lon) : 900;
    const equip = flight.equip || DBA.equipFor(flight.airline, flight.num, flight.from, flight.to);
    const widebody = /^(B77|B78|A35|A38|A33|A34|B74|B76)/.test(equip);

    // Times: a tracker schedule's absolute instants win; otherwise the
    // deterministic or user-entered airport-local wall time and date.
    const trackerSchedule = flight.scheduleSource === "flightaware" && !flight.simulated &&
      Number.isFinite(+flight.depEpoch);
    let depMin = baseDepMinutes(flight.airline, flight.num);
    if (flight.depTime) { const [hh, mm] = flight.depTime.split(":").map(Number); depMin = hh * 60 + mm; }
    const depAnchor = { tz: tzO, tzD };
    let depSched, arrSched;
    if (trackerSchedule) {
      const [d, a, hh, mm, localDate] = schedAbs(depAnchor, flight);
      depSched = d; arrSched = a; depMin = hh * 60 + mm;
      depAnchor.date = localDate;
    } else {
      depAnchor.date = flight.date;
    }
    const [y, mo, d] = String(depAnchor.date || flight.date).split("-").map(Number);
    if (!trackerSchedule) depSched = Geo.zonedToInstant(tzO, y, mo, d, Math.floor(depMin / 60), depMin % 60);
    if (!depSched) return null;
    let block = flight.blockMin || blockMinutes(distKm, equip);
    if (trackerSchedule) block = Math.max(1, Math.round((arrSched.getTime() - depSched.getTime()) / MIN));
    else arrSched = new Date(depSched.getTime() + block * MIN);

    // Irregular operations: a tracker schedule carries REAL estimated/actual
    // times and published delays (FlightAware) — those drive the plan. Only
    // non-tracker flights get the clearly-labeled deterministic simulation.
    let delayMin = 0, arrDelayMin = 0, cancelled = false;
    if (flight.cancelled || /cancel/i.test(flight.scheduleStatus || "")) cancelled = true;
    else if (!trackerSchedule) {
      const dr = U.rngFor(key + ":irregular");
      const p = dr();
      if (p < 0.008) cancelled = true;
      else if (p < 0.245) {
        const q = dr();
        delayMin = q < 0.6 ? 10 + Math.round(dr() * 5) * 1 : q < 0.92 ? 35 + Math.round(dr() * 11) * 5 : 95 + Math.round(dr() * 17) * 5;
      }
    }
    arrDelayMin = delayMin;
    if (trackerSchedule && !cancelled) {
      if (Number.isFinite(+flight.depDelayMin)) delayMin = Math.round(+flight.depDelayMin);
      if (Number.isFinite(+flight.arrDelayMin)) arrDelayMin = Math.round(+flight.arrDelayMin);
      if (Number.isFinite(+flight.depEpochEst)) delayMin = Math.round((+flight.depEpochEst - depSched.getTime()) / MIN);
      if (Number.isFinite(+flight.arrEpochEst)) arrDelayMin = Math.round((+flight.arrEpochEst - arrSched.getTime()) / MIN);
    }

    const gateOpenSched = new Date(depSched.getTime() - (widebody ? 85 : 72) * MIN);
    const boardingSched = new Date(depSched.getTime() - (widebody ? 50 : 36) * MIN);
    const depEst = new Date(depSched.getTime() + delayMin * MIN);
    const gateOpenEst = cancelled ? null : new Date(Math.max(gateOpenSched, new Date(depEst.getTime() - (widebody ? 85 : 72) * MIN)));
    const boardingEst = cancelled ? null : new Date(Math.max(boardingSched, new Date(depEst.getTime() - (widebody ? 50 : 36) * MIN)));

    const taxiOut = 12 + Math.round(r() * 9);
    const taxiIn = 6 + Math.round(r() * 8);
    const wheelsUpSched = new Date(depSched.getTime() + taxiOut * MIN);
    const touchdownSched = new Date(wheelsUpSched.getTime() + (block - taxiOut - taxiIn) * MIN);
    const gateArrSched = new Date(touchdownSched.getTime() + taxiIn * MIN);
    let wheelsUpEst = null, touchdownEst = null, gateArrEst = null;
    if (!cancelled) {
      wheelsUpEst = new Date(wheelsUpSched.getTime() + delayMin * MIN);
      const realArr = trackerSchedule && Number.isFinite(+flight.arrEpochEst) ? +flight.arrEpochEst : null;
      gateArrEst = new Date(realArr != null
        ? Math.max(realArr, wheelsUpEst.getTime() + 10 * MIN)
        : gateArrSched.getTime() + arrDelayMin * MIN);
      touchdownEst = new Date(Math.max(gateArrEst.getTime() - taxiIn * MIN, wheelsUpEst.getTime() + 5 * MIN));
    }

    // airport details — real gates/terminals/registration from the tracker win;
    // anything it doesn't broadcast is a deterministic on-device placeholder.
    const termLetters = "ABCDE";
    const terminal = flight.realTermO || termLetters[Math.floor(r() * 5)];
    const gateNum = 1 + Math.floor(r() * 38);
    const gate = flight.realGateO || `${terminal}${gateNum}${r() < 0.25 ? ["", "", "1", "2"][Math.floor(r() * 4)] : ""}`;
    const arrTerminal = flight.realTermD || termLetters[Math.floor(r() * 5)];
    const arrGate = flight.realGateD || `${arrTerminal}${1 + Math.floor(r() * 38)}`;
    const checkinDesk = `${"JKLMNP"[Math.floor(r() * 5)]}${1 + Math.floor(r() * 24)}`;
    const carousel = 1 + Math.floor(r() * 22);

    // aircraft & registration
    const regPrefixes = ["N", "G-", "D-", "F-", "EC-", "I-", "OO-", "C-G", "VH-", "9V-"];
    const reg = flight.realReg || regPrefixes[Math.floor(r() * regPrefixes.length)] +
      (100 + Math.floor(r() * 800)) + ["AB", "CD", "EF", "GH", "JK", "LM", "NP", "QR", "ST", "UV"][Math.floor(r() * 10)];

    return {
      flight, apO, apD, tzO, tzD, distKm, equip, widebody, block, delayMin, arrDelayMin, cancelled,
      diverted: trackerSchedule && flight.diverted === true,
      opsActual: trackerSchedule && flight.opsActual === true,
      gateReal: !!flight.realGateO, arrGateReal: !!flight.realGateD, regReal: !!flight.realReg,
      simulated: !trackerSchedule,
      depSched, arrSched, gateOpenSched, boardingSched, wheelsUpSched, touchdownSched, gateArrSched,
      depEst, arrEst: cancelled ? null : new Date(gateArrEst.getTime()),
      gateOpenEst, boardingEst, wheelsUpEst, touchdownEst, gateArrEst,
      terminal, gate, checkinDesk, arrTerminal, arrGate, carousel, reg,
    };
  }

  const cache = new Map();
  E.plan = function (flight) {
    const key = opsSeed(flight) + ":" + (flight.equip || "") + (flight.depTime || "") + (flight.scheduleSource || "") +
      (flight.simulated ? "sim" : "") + (flight.depEpoch || "") + (flight.arrEpoch || "") + (flight.cancelled ? "x" : "") +
      (flight.depEpochEst || "") + (flight.arrEpochEst || "") +
      (flight.depDelayMin != null ? "d" + flight.depDelayMin : "") + (flight.arrDelayMin != null ? "a" + flight.arrDelayMin : "") +
      (flight.realGateO || "") + (flight.realGateD || "") + (flight.realTermO || "") + (flight.realTermD || "") +
      (flight.realReg || "") + (flight.diverted ? "v" : "") + (flight.opsActual ? "!" : "");
    let p = cache.get(key);
    if (!p) { p = buildOps(flight); cache.set(key, p); }
    return p;
  };

  /* ---------- live state machine ---------- */
  E.stateAt = function (flight, now) {
    const p = E.plan(flight);
    const t = now.getTime();
    const st = { plan: p, phase: "scheduled", chip: null, progress: 0, nextEvent: null };

    if (p.cancelled) {
      st.phase = "cancelled";
      st.chip = { label: "Cancelled", cls: "canceled" };
      return st;
    }
    const onTimeish = p.delayMin === 0 && p.arrDelayMin === 0;
    const delayChip = () => p.delayMin > 0 ? { label: `Delayed +${p.delayMin}m`, cls: "delayed" }
      : p.delayMin < 0 ? { label: `${-p.delayMin}m early`, cls: "on-time" }
      : { label: `Delayed${p.arrDelayMin ? " +" + p.arrDelayMin + "m" : ""}`, cls: "delayed" };

    if (t < p.gateOpenEst.getTime()) {
      st.phase = t >= p.depSched.getTime() - 24 * 3600e3 ? "checkin" : "scheduled";
      st.chip = onTimeish ? { label: "On Time", cls: "on-time" } : delayChip();
    } else if (t < p.boardingEst.getTime()) {
      st.phase = "gate-open";
      st.chip = onTimeish ? { label: "At the Gate", cls: "gate" } : delayChip();
    } else if (t < p.wheelsUpEst.getTime()) {
      st.phase = "boarding";
      st.chip = onTimeish ? { label: "Boarding", cls: "boarding" } : delayChip();
    } else if (t < p.touchdownEst.getTime()) {
      st.phase = "enroute";
      const pr = (t - p.wheelsUpEst.getTime()) / (p.touchdownEst.getTime() - p.wheelsUpEst.getTime());
      st.progress = U.clamp(pr, 0, 1);
      st.chip = p.diverted ? { label: "Diverted", cls: "canceled" } : { label: "En Route", cls: "enroute" };
    } else if (t < p.gateArrEst.getTime()) {
      st.phase = "landed-taxi";
      st.progress = 1;
      st.chip = { label: "Landed", cls: "enroute" };
    } else {
      st.phase = "arrived";
      st.progress = 1;
      st.chip = p.arrDelayMin > 0 ? { label: `Arrived +${p.arrDelayMin}m`, cls: "delayed" } : { label: "Arrived", cls: "arrived" };
    }

    // next event for countdowns
    const evs = E.eventsFor(flight, now);
    st.nextEvent = evs.find((e) => e.state !== "done") || null;
    return st;
  };

  /* ---------- timeline events ---------- */
  E.eventsFor = function (flight, now) {
    const p = E.plan(flight);
    const t = now.getTime();
    const mk = (id, title, sub, sched, est, icon) => {
      const eff = est || sched;
      let state = "upcoming";
      if (eff && t >= eff.getTime()) state = "done";
      return { id, title, sub, sched, est, eff, state, icon };
    };
    const evs = [
      mk("checkin", "Check-in opens", `Bag drop & boarding pass · desk ${p.checkinDesk} (est.)`, new Date(p.depSched.getTime() - 24 * 3600e3), p.cancelled ? null : new Date(p.depEst.getTime() - 24 * 3600e3)),
      mk("gate", "Gate opens", `Terminal ${p.terminal} · Gate ${p.gate}${p.gateReal ? "" : " (est.)"}`, p.gateOpenSched, p.gateOpenEst),
      mk("boarding", "Boarding begins", `${flight.seat ? "Seat " + flight.seat : "Find your seat"} · Group boarding`, p.boardingSched, p.boardingEst),
      mk("dep", "Departure", `Scheduled ${U.fmtClock(Geo.minutesInZone(p.depSched, p.tzO))} · ${p.equip} · ${p.reg}${p.regReal ? "" : " (est.)"}`, p.depSched, p.depEst),
      mk("arr", "Arrival", `Gate ${p.arrGate} · Terminal ${p.arrTerminal}${p.arrGateReal ? "" : " (est.)"}`, p.touchdownSched, p.touchdownEst),
      mk("gatearr", "At the arrival gate", `Terminal ${p.arrTerminal} · Gate ${p.arrGate}${p.arrGateReal ? "" : " (est.)"}`, p.gateArrSched, p.gateArrEst),
      mk("bags", "Bags on carousel", `Carousel ${p.carousel} (est.)`, new Date(p.gateArrSched.getTime() + 18 * MIN), p.cancelled ? null : new Date(p.gateArrEst.getTime() + 18 * MIN)),
    ];
    if (p.cancelled) return evs.map((e) => ({ ...e, est: null, eff: e.sched }));
    return evs;
  };

  /* ---------- live position while airborne ---------- */
  E.livePosition = function (flight, now) {
    const st = E.stateAt(flight, now);
    if (st.phase !== "enroute" && st.phase !== "landed-taxi") return null;
    const p = st.plan;
    if (!p.apO || !p.apD) return null;
    let t = st.progress;
    if (st.phase === "landed-taxi") t = 1;
    const [lat, lon] = Geo.pointAlong(p.apO.lat, p.apO.lon, p.apD.lat, p.apD.lon, Math.min(1, t * 0.985 + 0.007));
    const ahead = Geo.pointAlong(p.apO.lat, p.apO.lon, p.apD.lat, p.apD.lon, Math.min(1, t + 0.02));
    const hdg = Geo.bearing(lat, lon, ahead[0], ahead[1]);
    const prof = Geo.profile(t, p.distKm);
    let phaseLabel = prof.phase;
    if (st.phase === "landed-taxi") phaseLabel = "Taxiing to gate";
    return { lat, lon, hdg, progress: t, altFt: prof.altFt, spdKt: prof.spdKt, phaseLabel, etaMs: p.touchdownEst - now.getTime(), state: st };
  };

  /* ---------- connections ---------- */
  E.MCT = function (prevPlan, nextPlan) {
    const intl = prevPlan.apO && prevPlan.apD && prevPlan.apO.country !== prevPlan.apD.country;
    return intl ? 75 : 35;
  };
  E.connectionInfo = function (prevFlight, nextFlight, now) {
    const p1 = E.plan(prevFlight), p2 = E.plan(nextFlight);
    if (!p1.apD || !p2.apO || p1.apD.iata !== p2.apO.iata) return null;
    const arrRef = p1.gateArrEst || p1.gateArrSched;
    const depRef = p2.depEst || p2.depSched;
    if (depRef.getTime() - arrRef.getTime() < 0 && prevFlight.date === nextFlight.date) { /* same day but weird order */ }
    const groundMin = Math.round((depRef.getTime() - arrRef.getTime()) / MIN);
    const schedGround = Math.round((p2.depSched.getTime() - p1.gateArrSched.getTime()) / MIN);
    if (schedGround < 0 || schedGround > 26 * 60) return null; // not a connection
    const mct = E.MCT(p1, p2);
    let level = "ok";
    if (groundMin < 0) level = "missed";
    else if (groundMin < mct) level = "risk";
    else if (groundMin < mct + 35) level = "tight";
    return { groundMin, schedGround, mct, level, airport: p1.apD };
  };

  /* ---------- inbound aircraft & turnaround ---------- */
  // Deterministic "the airplane comes from somewhere" model: pick a plausible prior
  // leg into the origin, compute its arrival vs our departure and flag tight turnarounds.
  E.inboundFor = function (flight) {
    const p = E.plan(flight);
    if (!p.apO || !p.apD) return null;
    const key = `inb:${flight.airline}:${flight.num}:${flight.date}`;
    const r = U.rngFor(key);

    // candidate prior legs: same airline routes arriving at our origin (else any carrier)
    let cands = [];
    const alRoutes = DBA.routesByAirline[flight.airline] || [];
    for (const rt of alRoutes) if (rt.dst === flight.from && rt.src !== flight.to) cands.push(rt);
    if (!cands.length) {
      for (const al in DBA.routesByAirline) {
        if (al === flight.airline) continue;
        const lst = DBA.routesByAirline[al];
        if (lst.length < 30) continue;
        for (let i = 0; i < lst.length && i < 40; i++) { const rt = lst[i]; if (rt.dst === flight.from && rt.src !== flight.to) { cands.push(rt); break; } }
      }
    }
    if (!cands.length) return null;
    const prev = cands[Math.floor(r() * cands.length)];

    // scheduled turnaround: widebody longer, plus deterministic jitter
    const turnMin = (p.widebody ? 65 : 42) + Math.round(r() * 30);
    // prior leg block time from its own identity
    const pf = { airline: prev.al || flight.airline, num: String(1000 + Math.floor(r() * 8999)), from: prev.src, to: prev.dst, date: flight.date };
    let pp; try { pp = E.plan(pf); } catch (e) { return null; }

    // prior leg arrives `turnMin` before our scheduled departure (its own delay applies)
    const arrSched = new Date(p.depSched.getTime() - turnMin * MIN);
    const depPrevSched = new Date(arrSched.getTime() - pp.block * MIN);
    const prevDelay = Math.round(pp.delayMin * 0.85); // correlated but not identical
    const arrEst = new Date(arrSched.getTime() + prevDelay * MIN);
    const slackMin = Math.round((p.depEst.getTime() - arrEst.getTime()) / MIN);
    let level = "ok";
    if (slackMin < 0) level = "late-in"; else if (slackMin < turnMin) level = "tight";

    return {
      flight: pf, fromAp: pp.apO, num: pf.num, airline: prev.al || flight.airline,
      depSchedPrev: depPrevSched, arrSched, arrEst, delayMin: prevDelay,
      turnMin, slackMin, level, equip: p.equip,
    };
  };

  /* ---------- helpers for UI ---------- */
  E.flightTitle = function (f) { return `${f.airline || ""}${f.num}`.trim() || "Flight"; };
  E.routeLabel = (f) => `${f.from} → ${f.to}`;
})();
