/* Flightkick — route & live position maps (SVG, equirectangular 360x180 space) */
(function () {
  const MV = (window.MapView = {});
  const NS = "http://www.w3.org/2000/svg";

  const px = (lon) => lon + 180;   // world path space: x = lon+180, y = 90-lat
  const py = (lat) => 90 - lat;

  function el(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  // sample great-circle into lon/lat points, splitting at antimeridian jumps
  function arcPoints(a, b, n) {
    const pts = [];
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const [lat, lon] = Geo.pointAlong(a.lat, a.lon, b.lat, b.lon, i / n);
      if (prev && Math.abs(lon - prev[1]) > 180) pts.push(null); // break segment
      pts.push([lon, lat]);
      prev = [lon, lat];
    }
    return pts;
  }

  function segToPath(pts, fromIdx, toIdx) {
    let d = "", pen = false;
    for (let i = Math.max(0, fromIdx); i <= Math.min(pts.length - 1, toIdx); i++) {
      const p = pts[i];
      if (!p) { pen = false; continue; }
      d += (pen ? "L" : "M") + px(p[0]).toFixed(2) + " " + py(p[1]).toFixed(2);
      pen = true;
    }
    return d;
  }

  /* build a map card.
   * opts: { fromAp, toAp, progress (0..1|null), live:{lat,lon,hdg}|null, height(px) } */
  MV.build = function (opts) {
    const wrap = U.h("div", { class: "map-wrap", style: opts.fill ? { height: "100%", minHeight: "0" } : { height: (opts.height || 200) + "px" } });
    const svg = el("svg", { preserveAspectRatio: "xMidYMid slice" });

    const a = opts.fromAp, b = opts.toAp;
    if (!a || !b) { wrap.appendChild(U.h("div", { class: "map-badge", text: "Unknown airport" })); return wrap; }

    const pts = arcPoints(a, b, 72);
    // bbox from airports + arc (ignore nulls), padded
    let minX = Math.min(px(a.lon), px(b.lon)), maxX = minX, minY = py(a.lat), maxY = minY;
    for (const p of pts) { if (!p) continue; const x = px(p[0]), y = py(p[1]); if (Math.abs(x - px(a.lon)) > 180 && Math.abs(x - px(b.lon)) > 180) continue; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    if (opts.live) { const x = px(opts.live.lon), y = py(opts.live.lat); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    let w = Math.max(34, (maxX - minX) * 1.5), hgt = Math.max(20, (maxY - minY) * 1.7);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    // keep sane aspect for the card — or match the container's aspect in fill
    // mode, so "slice" scales to fit instead of cropping a portrait viewport.
    if (opts.aspect) {
      if (w / hgt < opts.aspect) w = hgt * opts.aspect; else hgt = w / opts.aspect;
    }
    else if (w / hgt < 1.4) w = Math.max(w, hgt * 1.6); else if (w / hgt > 5) hgt = w / 5;
    svg.setAttribute("viewBox", `${(cx - w / 2).toFixed(2)} ${(cy - hgt / 2).toFixed(2)} ${w.toFixed(2)} ${hgt.toFixed(2)}`);

    const land = el("path", { d: window.WORLD_PATH || "", class: "map-land" });
    svg.appendChild(land);

    // graticule-ish equator/meridian hint lines omitted for clarity
    // With a real fix, split the arc at the sample nearest the aircraft so the
    // flown/remaining halves match reality, not a guessed progress fraction.
    let progIdx;
    if (opts.live) {
      progIdx = 0;
      let bestD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const q = pts[i]; if (!q) continue;
        const d = Geo.haversineKm(q[1], q[0], opts.live.lat, opts.live.lon);
        if (d < bestD) { bestD = d; progIdx = i; }
      }
    } else {
      progIdx = Math.round((opts.progress != null ? opts.progress : 0) * (pts.length - 1));
    }
    if (progIdx > 2) svg.appendChild(el("path", { d: segToPath(pts, 0, progIdx), class: "map-arc-done" }));
    svg.appendChild(el("path", { d: segToPath(pts, Math.max(0, progIdx), pts.length - 1), class: "map-arc-todo" }));

    // Airports: size labels in viewBox units so they stay readable instead of
    // becoming enormous when a short route is zoomed into the card.
    const labelSize = Math.max(0.9, w * 0.024);
    const dotRadius = Math.max(0.65, w * 0.008);
    [[a, a.iata], [b, b.iata]].forEach(([ap, code]) => {
      const x = px(ap.lon), y = py(ap.lat);
      svg.appendChild(el("circle", { cx: x, cy: y, r: dotRadius, class: "map-dot", "vector-effect": "non-scaling-stroke" }));
      const anchor = x > cx + w * 0.30 ? "end" : "start";
      const dx = anchor === "end" ? -labelSize * 0.9 : labelSize * 0.9;
      const dy = y < cy - hgt * 0.35 ? labelSize * 1.5 : -labelSize * 0.65;
      const t = el("text", { x: x + dx, y: y + dy, class: "map-label", "text-anchor": anchor });
      t.style.fontSize = labelSize.toFixed(2) + "px";
      t.textContent = code;
      svg.appendChild(t);
    });

    // plane marker (real fixes get a soft radar halo)
    if (opts.live) {
      const x = px(opts.live.lon), y = py(opts.live.lat);
      const s = Math.max(1.1, w * 0.026);
      const g = el("g", { transform: `translate(${x.toFixed(2)} ${y.toFixed(2)})` });
      if (opts.live.real !== false) g.appendChild(el("circle", { r: (s * 1.7).toFixed(2), class: "plane-halo" }));
      const rot = el("g", { transform: `rotate(${(opts.live.hdg || 0).toFixed(1)})` });
      rot.appendChild(el("path", { d: `M0 ${-s} L${s * 0.75} ${s} L0 ${s * 0.45} L${-s * 0.75} ${s} Z`, class: "plane-marker" }));
      g.appendChild(rot);
      svg.appendChild(g);
    }

    wrap.appendChild(svg);
    return wrap;
  };

  MV.statsStrip = function (live) {
    const s = U.h("div", { class: "stats" });
    const mk = (b, span) => { const d = U.h("div", { class: "stat" }); d.appendChild(U.h("b", { text: b })); d.appendChild(U.h("span", { text: span })); return d; };
    s.appendChild(mk(live.altFt.toLocaleString() + " ft", "Altitude"));
    s.appendChild(mk(live.spdKt.toLocaleString() + " kt", "Ground speed"));
    const hasEta = Number.isFinite(live.etaMs);
    s.appendChild(mk(hasEta ? Math.max(0, Math.round(live.etaMs / U.MIN)) + " min" : "—", hasEta ? "To touchdown" : "ETA unavailable"));
    return s;
  };
})();
