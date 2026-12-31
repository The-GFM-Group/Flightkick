/* Flightkick — seat maps (generated per aircraft family).
 *
 * One CSS grid per cabin with explicit aisle columns. Premium rows span the
 * SAME column tracks as economy, so aisles line up across cabins and premium
 * pods (1-2-1 widebody, 2-2 narrowbody) sit in their real positions. No seat
 * is ever faked as occupied — Flightkick doesn't have seat-inventory data. */
(function () {
  const SM = (window.SeatMap = {});

  function specFor(equip) {
    if (/^(E17|E19|CR[79]|DH8|AT7|E70|E75)/.test(equip)) return { narrow: true, first: 0, rows: 26, exits: [] };
    if (/^A319/.test(equip)) return { narrow: true, first: 0, fl: [], rows: 27, exits: [5, 6] };
    if (/^(A32[01]|A20N|B73)/.test(equip)) return { narrow: true, first: 0, fl: [], rows: equip.startsWith("A321") ? 32 : 30, exits: [10, 11] };
    if (/^(B77W|B772)/.test(equip)) return { narrow: false, first: 6, rows: 40, exits: [12, 22] };
    if (/^(B78[89])/.test(equip)) return { narrow: false, first: 6, rows: 33, exits: [10, 19] };
    if (/^(A35)/.test(equip)) return { narrow: false, first: 6, rows: 38, exits: [11, 21] };
    if (/^(A3[34])/.test(equip)) return { narrow: false, first: 4, rows: 30, exits: [9, 17] };
    if (/^A38/.test(equip)) return { narrow: false, first: 8, rows: 35, exits: [10, 20] };
    if (/^(B7[456])/.test(equip)) return { narrow: false, first: 4, rows: 28, exits: [9, 16] };
    return { narrow: true, first: 0, fl: [], rows: 28, exits: [10] };
  }

  // Shared column geometry: full-width letter row + fixed aisle tracks.
  SM.layout = function (flight) {
    const spec = specFor(Engine.plan(flight).equip);
    const full = spec.narrow ? "ABCDEF" : "ABCDEFGH";
    const groups = spec.narrow ? [3, 3] : [2, 4, 2];
    const colOf = {}; const tracks = [];
    let col = 2, used = 0;
    for (let gi = 0; gi < groups.length; gi++) {
      for (let k = 0; k < groups[gi]; k++) { colOf[full[used++]] = col++; tracks.push("30px"); }
      if (gi < groups.length - 1) { col++; tracks.push("20px"); }
    }
    const premiumLetters = spec.first ? (spec.narrow ? "ABEF" : "ADEH") : "";
    const rows = [];
    for (let i = 1; i <= spec.rows; i++) rows.push(i);
    return {
      full, groups, colOf, tracks, rows, exitRows: spec.exits,
      premiumRows: premiumLetters ? rows.slice(0, spec.first) : [],
      premiumLetters,
    };
  };

  // Legacy single-seat records → cabin guess by letter position.
  SM.cabinOfSeat = function (flight, seat) {
    const L = String(seat || "").replace(/[0-9]/g, "");
    return flight && SM.layout(flight).premiumLetters.includes(L) ? "premium" : "econ";
  };

  SM.render = function (flight, onPick) {
    const lay = SM.layout(flight);
    const cur = flight.seats || (flight.seat ? { cabin: SM.cabinOfSeat(flight, flight.seat), seat: flight.seat } : null);

    function seatEl(cabin, rowNum, letter, exit) {
      const name = `${rowNum}${letter}`;
      const sel = cur && cur.cabin === cabin && cur.seat === name;
      const s = U.h("button", {
        class: `seat ${cabin}${exit ? " exit" : ""}${sel ? " sel" : ""}`, type: "button",
        "aria-label": `${cabin === "premium" ? "Premium" : "Economy"} seat ${name}`,
      });
      s.addEventListener("click", () => { onPick(cabin, name); U.vibrate(10); });
      return s;
    }

    const wrap = U.h("div");
    const scroll = U.h("div", { class: "seatmap-scroll" });
    const grid = U.h("div", { class: "seatmap-grid" });
    grid.style.gridTemplateColumns = `28px ${lay.tracks.join(" ")} 26px`;
    const LAST = lay.colOf[lay.full[lay.full.length - 1]] + 1;

    function place(el, col) { el.style.gridColumn = String(col); grid.appendChild(el); }

    // letter heads
    place(U.h("div", { class: "seat-num" }), 1);
    for (const L of lay.full) place(U.h("div", { class: "seat-head", text: L }), lay.colOf[L]);
    place(U.h("div", { class: "seat-num" }), LAST);

    function band(title, meta) {
      const b = U.h("div", { class: "cabin-band" }, [U.h("strong", { text: title }), U.h("span", { text: meta })]);
      b.style.gridColumn = `1 / -1`;
      grid.appendChild(b);
    }

    function cabinRows(title, meta, rows, seatLetters, cabin) {
      if (!rows.length) return;
      band(title, meta);
      for (const rowNum of rows) {
        const exit = lay.exitRows.includes(rowNum);
        place(U.h("div", { class: "seat-num", text: String(rowNum) }), 1);
        for (const L of lay.full) {
          const el = seatLetters.includes(L) ? seatEl(cabin, rowNum, L, exit) : U.h("div", { class: "seat-blank" });
          place(el, lay.colOf[L]);
        }
        place(U.h("div", { class: "seat-num" + (exit ? " exit" : ""), text: String(rowNum) }), LAST);
      }
    }

    cabinRows("Premium", lay.premiumLetters === "ADEH" ? "1 · 2 · 1 pods" : "2 · 2 pods",
      lay.premiumRows, lay.premiumLetters, "premium");
    const ecoRows = lay.premiumRows.length ? lay.rows.filter((r) => !lay.premiumRows.includes(r)) : lay.rows;
    cabinRows("Economy", lay.groups.join(" · "), ecoRows, lay.full, "econ");

    scroll.appendChild(grid);
    wrap.appendChild(scroll);
    wrap.appendChild(U.h("div", { class: "legend" }, [
      U.h("span", { html: `<i class="lg" style="background:var(--accent)"></i>Selected` }),
      U.h("span", { html: `<i class="lg" style="background:color-mix(in srgb,var(--accent) 16%,transparent);border:1.4px solid color-mix(in srgb,var(--accent) 38%,transparent)"></i>Available` }),
      U.h("span", { html: `<i class="lg" style="width:3px;height:13px;background:var(--ontime);border-radius:2px"></i>Exit row` }),
    ]));
    return wrap;
  };
})();
