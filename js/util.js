/* Flightkick — utilities (DOM-free where possible) */
(function () {
  const U = (window.U = {});

  /* ---------- DOM ---------- */
  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  U.h = function (tag, attrs, children) {
    if (typeof tag === "string" && /^[\s<]/.test(tag)) {
      const tpl = document.createElement("template");
      tpl.innerHTML = tag.trim();
      return tpl.content.firstChild;
    }
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    if (children != null) {
      (Array.isArray(children) ? children : [children]).forEach((c) => {
        if (c == null || c === false) return;
        el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
      });
    }
    return el;
  };
  U.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- deterministic RNG ---------- */
  U.hash32 = function (str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  U.mulberry32 = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  U.rngFor = (key) => U.mulberry32(U.hash32(key));
  U.pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

  /* ---------- time ---------- */
  U.MIN = 60e3; U.HOUR = 3600e3; U.DAY = 864e5;

  U.dateKey = function (d) {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
    return p.format(d); // not used for local keys
  };
  U.localKey = function (dateObj) {
    const y = dateObj.getFullYear(), m = String(dateObj.getMonth() + 1).padStart(2, "0"), d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };
  U.parseKey = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, 12, 0, 0); };

  U.fmtClock = function (mins, clock24) {
    // mins: minutes-of-day
    let h = Math.floor(((mins % 1440) + 1440) % 1440 / 60), m = ((Math.round(mins) % 60) + 60) % 60;
    if (clock24) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    const ap = h < 12 ? "AM" : "PM";
    let hh = h % 12; if (hh === 0) hh = 12;
    return `${hh}:${String(m).padStart(2, "0")}${ap}`;
  };
  U.fmtDur = function (mins) {
    mins = Math.max(0, Math.round(mins));
    const h = Math.floor(mins / 60), m = mins % 60;
    if (h === 0) return `${m} min`;
    return m ? `${h}h ${m}m` : `${h}h`;
  };
  U.fmtCountdown = function (ms) {
    if (ms <= 0) return "now";
    const s = Math.floor(ms / 1000);
    if (s < 60) return "<1 min";
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return mm ? `${h}h ${mm}m` : `${h}h`;
    const d = Math.floor(h / 24);
    return h % 24 >= 12 && d < 5 ? `${d + 1} days` : `${d} day${d > 1 ? "s" : ""}`;
  };
  U.fmtDayLong = function (dateObj, clock24) {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${days[dateObj.getDay()]}, ${months[dateObj.getMonth()]} ${dateObj.getDate()}`;
  };
  U.relDay = function (key, todayKey) {
    if (key === todayKey) return "Today";
    const t = U.parseKey(todayKey), d = U.parseKey(key);
    const diff = Math.round((d - t) / U.DAY);
    if (diff === 1) return "Tomorrow";
    if (diff === -1) return "Yesterday";
    return "";
  };

  /* ---------- misc ---------- */
  U.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  U.lerp = (a, b, t) => a + (b - a) * t;
  U.uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  U.vibrate = (ms) => { try { navigator.vibrate && navigator.vibrate(ms || 8); } catch (e) {} };

  U.download = function (filename, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 400);
  };
})();
