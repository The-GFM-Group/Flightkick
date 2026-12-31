/* Flightkick — local notification engine (event detection + Web Notifications API) */
(function () {
  const N = (window.Notify = {});
  const MIN = 60e3;

  // Events we announce per flight phase. Each has a stable key so it fires once.
  function eventsFor(flight, now) {
    const st = Engine.stateAt(flight, now);
    const p = st.plan;
    const evs = [];
    if (p.cancelled) {
      evs.push({ type: "cancelled", when: p.depSched.getTime(), title: `${Engine.flightTitle(flight)} cancelled`, body: `${flight.from} → ${flight.to} has been cancelled.` });
      return evs;
    }
    const push = (type, when, title, body) => evs.push({ type, when, title, body });
    push("boarding", p.boardingEst.getTime(), `Now boarding · ${Engine.flightTitle(flight)}`, `Gate ${p.gate} opens for boarding at ${flight.from}.`);
    push("departed", p.wheelsUpEst.getTime() + 60e3, `Departed ${flight.from}`, `${Engine.flightTitle(flight)} is airborne. En route to ${flight.to}.`);
    push("landed", p.touchdownEst.getTime() + 45e3, `Landed at ${flight.to}`, `${Engine.flightTitle(flight)} has landed. On approach to gate ${p.arrGate}.`);
    if (p.delayMin >= 20) {
      push("delay", p.depSched.getTime(), `Delayed · ${Engine.flightTitle(flight)}`, `Now departing ~${U.fmtClock(Geo.minutesInZone(p.depEst, p.tzO), Store.settings.clock24)} (+${p.delayMin} min).`);
    }
    // connection risk on next leg
    const trips = Store.trips();
    for (const other of trips) {
      if (other.id === flight.id) continue;
      const info = Engine.connectionInfo(flight, other, now);
      if (info && (info.level === "risk" || info.level === "missed")) {
        push("misconnect", p.depSched.getTime(), `${info.level === "missed" ? "Connection missed" : "Tight connection"} at ${flight.to}`,
          `${Engine.flightTitle(flight)} → ${Engine.flightTitle(other)}: only ${Math.max(0, info.groundMin)} min on the ground (min ${info.mct}).`);
      }
    }
    return evs;
  }

  N.permission = () => ("Notification" in window) ? Notification.permission : "unsupported";

  N.requestPermission = async function () {
    if (!("Notification" in window)) return "unsupported";
    try { return await Notification.requestPermission(); } catch (e) { return "denied"; }
  };

  // Called on every tick: detect newly-passed events for active flights and log them.
  N.check = function (now) {
    const fired = [];
    const horizonStart = now.getTime() - 6 * 3600e3;   // ignore things that passed long ago on first run
    const trips = Store.trips();
    for (const f of trips) {
      let depT;
      try { depT = Engine.plan(f).depSched.getTime(); } catch (e) { continue; }
      if (Math.abs(depT - now.getTime()) > 40 * U.DAY) continue; // only watch near-term flights
      for (const ev of eventsFor(f, now)) {
        const key = `${f.id}|${ev.type}|${f.date}`;
        if (Store.seenHas(key)) continue;
        if (ev.when <= horizonStart) { Store.seenAdd(key); continue; } // stale on first sync
        if (ev.when > now.getTime()) continue;                          // not yet
        Store.seenAdd(key);
        const note = Store.pushNote({ tripId: f.id, key, type: ev.type, title: ev.title, body: ev.body });
        fired.push(note);
        systemNotify(note);
      }
    }
    return fired;
  };

  function systemNotify(note) {
    if (!Store.settings.notifications) return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const n = new Notification(note.title, { body: note.body, tag: note.key, icon: "icons/icon-192.png", badge: "icons/icon-192.png" });
      n.onclick = () => { window.focus(); if (window.App) App.go("/trip/" + note.tripId); };
    } catch (e) { /* iOS web app may block; in-app log still records it */ }
  }

  N.resetSeen = function () { Store.seenKeysClear && Store.seenKeysClear(); };
})();
