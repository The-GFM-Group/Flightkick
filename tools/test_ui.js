/* Headless UI smoke test (dev-only). Requires jsdom: npm i jsdom; run with NODE_PATH set to its node_modules. */
const { JSDOM, VirtualConsole } = require("jsdom");
const path = require("path");
const file = path.join(__dirname, "..", "index.html");

(async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push("jsdomError: " + (e.detail ? String(e.detail.stack || e.detail).split("\n").slice(0, 4).join(" | ") : e.message)));
  vc.on("error", (...a) => errors.push("console.error: " + a.map(String).join(" ")));
  const dom = await JSDOM.fromFile(file, {
    virtualConsole: vc,
    runScripts: "dangerously", resources: "usable", pretendToBeVisual: true,
    url: "http://localhost:8420/index.html",
    beforeParse(window) {
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      window.confirm = () => true;
      window.alert = () => {};
      try { window.navigator.vibrate = () => {}; } catch (e) {}
      window.scrollTo = () => {};
      const origErr = window.console.error;
      window.console.error = (...a) => { errors.push(a.map(String).join(" ")); origErr(...a); };
      window.addEventListener("error", (e) => errors.push("window.onerror: " + e.message));
    },
  });
  const w = dom.window, d = w.document;
  await new Promise((r) => { w.addEventListener("load", r); setTimeout(r, 5000); });
  for (let i = 0; i < 60 && !w.App; i++) await new Promise((r) => setTimeout(r, 100));

  const step = async (name, fn) => {
    try { await fn(); console.log("ok -", name); }
    catch (e) { errors.push(name + ": " + (e.stack || "").split("\n").slice(0, 3).join(" | ")); console.log("ERR-", name, e.message); }
  };
  const click = async (el) => { el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); await new Promise((r) => setTimeout(r, 60)); };
  const nav = async (h) => { w.location.hash = h; w.dispatchEvent(new w.Event("hashchange")); await new Promise((r) => setTimeout(r, 120)); };

  await step("boot + today renders", async () => { if (!d.querySelector("#view").textContent.trim()) throw new Error("empty view"); });
  await step("first run is empty — no fictional flights ever seeded", async () => {
    await new Promise((r) => setTimeout(r, 300));
    const t = d.getElementById("view").textContent;
    if (!t.includes("No flights yet")) throw new Error("first run should be empty: " + t.slice(0, 80));
    if (/fictional|Start my flight journal|Load fictional/i.test(t)) throw new Error("demo seed found");
    if (w.Store.trips().length) throw new Error("trips seeded on first run");
    if (w.Store.demoTrips && w.Store.demoTrips().length) throw new Error("demo trips present");
  });

  await step("close sheet", async () => { const root = d.getElementById("sheet-root"); root.classList.remove("sheet-open"); root.innerHTML = ""; });
  await step("+ button opens add sheet", async () => { await click(d.getElementById("btn-add")); if (!d.querySelector(".sheet")) throw new Error("no sheet"); });

  await step("airport search & pick both ends — failed lookup stays honest (no simulated escape hatch)", async () => {
    w.Schedule.route = async () => ({ ok: false, error: "Dated schedules need python server.py running alongside the app." });
    const inputs = d.querySelectorAll(".sheet input[type=search]");
    if (inputs.length < 2) throw new Error("search fields: " + inputs.length);
    const pickFirst = async (input, q) => {
      input.value = q; input.dispatchEvent(new w.Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      const list = input.closest(".field").querySelector(".ac-list:not([hidden])");
      if (!list || !list.querySelector(".ac-item")) throw new Error("no results for " + q);
      await click(list.querySelector(".ac-item"));
    };
    await pickFirst(inputs[0], "london heathrow");
    const inputs2 = d.querySelectorAll(".sheet input[type=search]");
    await pickFirst(inputs2[1], "new york");
    await new Promise((r) => setTimeout(r, 200));
    const sheet = d.querySelector(".sheet");
    if (!sheet.textContent.includes("python server.py")) throw new Error("honest error not shown: " + sheet.textContent.slice(0, 120));
    if (/simulated/i.test(sheet.textContent)) throw new Error("simulated option offered after failure");
  });

  await step("real tracker options appear once the lookup works", async () => {
    w.Schedule.route = async (from, to, date) => {
      const dep = Date.parse(date + "T12:00:00Z");
      const arr = dep + 120 * 60000;
      return {
        ok: true, source: "FlightAware", relay: "UI test relay", routeUrl: "", fetchedAt: new Date().toISOString(),
        flights: [{
          airline: "UA", num: "1205", from, to, date, depEpoch: dep, arrEpoch: arr, blockMin: 120,
          equip: "B772", callsign: "UAL1205", scheduleSource: "flightaware",
          scheduleLabel: "FlightAware scheduled flight", scheduleRelay: "UI test relay",
          scheduleFetchedAt: new Date().toISOString(), scheduleStatus: "Scheduled", simulated: false,
        }],
      };
    };
    const dateIn = d.querySelector(".sheet input[type=date]");
    if (dateIn) {
      const tmrw = new Date(w.Date.now() + 864e5);
      dateIn.value = `${tmrw.getFullYear()}-${String(tmrw.getMonth() + 1).padStart(2, "0")}-${String(tmrw.getDate()).padStart(2, "0")}`;
      dateIn.dispatchEvent(new w.Event("change", { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 250));
    const src = d.querySelector(".sheet .schedule-source");
    if (!src || !src.classList.contains("real")) throw new Error("no real source card");
    if (!d.querySelector(".schedule-option")) throw new Error("no dated schedule option");
  });

  await step("save flight -> detail", async () => {
    const option = d.querySelector(".schedule-option");
    if (!option) throw new Error("option vanished");
    await click(option);
    const save = [...d.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("Add to My Trips"));
    if (!save || save.disabled) throw new Error("no enabled save button");
    await click(save); await new Promise((r) => setTimeout(r, 250));
    if (!w.location.hash.startsWith("#/trip/")) throw new Error("hash=" + w.location.hash);
  });

  await step("detail has timeline, seat map, inbound aircraft", async () => {
    const v = d.getElementById("view").textContent;
    for (const s of ["Timeline — tracker schedule + simulated operations", "generated on-device", "Pick your seat", "Flight details", "Inbound aircraft"]) if (!v.includes(s)) throw new Error("missing: " + s);
  });

  await step("seat selection persists", async () => {
    const seat = d.querySelector(".seat:not(.blocked)"); if (!seat) throw new Error("no free seats");
    await click(seat);
    if (!d.getElementById("view").textContent.includes("Seat ")) throw new Error("not saved");
  });

  await step("edit: booking ref + notes saved, history recorded", async () => {
    const b = [...d.querySelectorAll("#view button")].find((x) => x.textContent === "Edit");
    await click(b); if (!d.querySelector(".sheet")) throw new Error("no edit sheet");
    const bi = [...d.querySelectorAll(".sheet input")].find((i2) => (i2.placeholder || "").includes("record locator"));
    if (!bi) throw new Error("no booking ref field");
    bi.value = "qz7x2k"; bi.dispatchEvent(new w.Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 80));
    const ta = [...d.querySelectorAll(".sheet textarea")][0];
    if (ta) { ta.value = "aisle please"; ta.dispatchEvent(new w.Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 80)); }
    d.getElementById("sheet-root").classList.remove("sheet-open"); d.getElementById("sheet-root").innerHTML = "";
    const v = d.getElementById("view").textContent;
    if (!v.includes("QZ7X2K")) throw new Error("booking ref not shown (uppercased)");
    if (!v.includes("Private notes")) throw new Error("notes not shown");
    if (!v.includes("Change history")) throw new Error("change history missing");
  });

  await step("trips view shows itinerary", async () => { await nav("#/trips"); if (!d.getElementById("view").textContent.includes("→")) throw new Error("no legs"); });
  await step("alerts view renders", async () => { await nav("#/alerts"); if (!d.getElementById("view").textContent.trim()) throw new Error("empty"); });

  await step("settings: theme + switches", async () => {
    await nav("#/settings");
    const sw = d.querySelector("#view .switch input"); if (!sw) throw new Error("no switch"); await click(sw);
    const segBtns = d.querySelectorAll("#view .seg button"); if (segBtns.length < 3) throw new Error("no theme segment");
    await click(segBtns[2]);
    if (d.documentElement.dataset.theme !== "dark") throw new Error("theme not applied");
  });

  await step("time machine slider", async () => {
    const s = d.querySelector("#view input[type=range]"); if (!s) throw new Error("no slider");
    s.value = "12"; s.dispatchEvent(new w.Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 80));
  });

  await step("today with offset renders flight state", async () => {
    await nav("#/today");
    const t = d.getElementById("view").textContent;
    if (!(t.includes("→") || t.includes("Recently arrived"))) throw new Error("flight missing");
  });

  await step("notification check runs", async () => { const fired = w.Notify.check(w.Store.now()); if (!Array.isArray(fired)) throw new Error("bad return"); });

  await step("travelers sheet: add + assign list", async () => {
    await nav("#/settings");
    const row = [...d.querySelectorAll("#view .row")].find((r) => r.textContent.includes("Travelers & groups"));
    if (!row) throw new Error("no travelers entry");
    await click(row);
    const inp = d.querySelector(".sheet input[type=text]"); if (!inp) throw new Error("no name input");
    inp.value = "Ada"; await click([...d.querySelectorAll(".sheet button")].find((b) => b.textContent === "Add"));
    if (w.Store.travelers().length !== 1) throw new Error("traveler not added");
    d.getElementById("sheet-root").innerHTML = "";
  });

  await step("custom airport: add + searchable", async () => {
    const row = [...d.querySelectorAll("#view .row")].find((r) => r.textContent.includes("Custom airports"));
    await click(row);
    const inputs = d.querySelectorAll(".sheet input");
    const byPh = (ph) => [...inputs].find((i2) => (i2.placeholder || "").includes(ph));
    byPh("XYZ").value = "ZZ7"; byPh("Somewhere Airfield").value = "Test Strip"; byPh("Nowhere") && (byPh("Nowhere").value = "Testville");
    const nums = [...inputs].filter((i2) => i2.type === "number"); nums[0].value = "10.5"; nums[1].value = "20.25";
    await click([...d.querySelectorAll(".sheet button")].find((b) => b.textContent.includes("Add custom airport")));
    if (!w.DBA.airport("ZZ7")) throw new Error("custom airport not registered");
    d.getElementById("sheet-root").innerHTML = "";
  });

  await step("export sheet lists 4 formats", async () => {
    const row = [...d.querySelectorAll("#view .row")].find((r) => r.textContent.includes("Export trips"));
    if (!row) throw new Error("no export entry");
    await click(row);
    const t = d.querySelector(".sheet").textContent;
    for (const s of ["JSON", "CSV", ".ics", "Itinerary text"]) if (!t.includes(s)) throw new Error("missing format: " + s);
    d.getElementById("sheet-root").innerHTML = "";
  });

  await step("import sheet opens with preview UI", async () => {
    const row = [...d.querySelectorAll("#view .row")].find((r) => r.textContent.includes("Import from CSV"));
    if (!row) throw new Error("no import entry");
    await click(row);
    const t = d.querySelector(".sheet").textContent;
    if (!t.includes("Duplicate") && !t.includes("Choose file")) throw new Error("import UI missing");
    d.getElementById("sheet-root").innerHTML = "";
  });

  await step("passport view renders", async () => {
    await nav("#/passport");
    const t = d.getElementById("view").textContent;
    if (!/passport/i.test(t) && !t.includes("Flights")) throw new Error("passport not rendered: " + t.slice(0, 60));
  });

  await step("data sources sheet lists real vs simulated", async () => {
    await nav("#/settings");
    const row = [...d.querySelectorAll("#view .row")].find((r) => r.textContent.includes("Data sources"));
    if (!row) throw new Error("no data sources entry");
    await click(row);
    const t = d.querySelector(".sheet").textContent;
    for (const s of ["adsb.lol", "adsbdb.com", "OpenFlights", "SIMULATED", "REAL"]) if (!t.includes(s)) throw new Error("missing: " + s);
    d.getElementById("sheet-root").innerHTML = "";
  });

  await step("/live is gone — old bookmarks land on Today", async () => {
    await nav("#/live");
    if (w.currentRoute === "/live") throw new Error("live route still handled");
    const t = d.getElementById("view").textContent;
    if (!t.trim()) throw new Error("empty view after /live");
  });

  await step("no simulated or fictional flights anywhere in the app", async () => {
    const bad = /fictional|simulated example|show simulated|Load fictional|fake flights/i;
    for (const route of ["#/today", "#/trips", "#/alerts", "#/settings", "#/passport"]) {
      await nav(route);
      const t = d.getElementById("view").textContent;
      if (bad.test(t)) throw new Error("fake-flight language on " + route + ": " + (t.match(bad) || [""])[0]);
    }
  });

  await step("tabbar has five tabs, no Live", async () => {
    const tabs = [...d.querySelectorAll("#tabbar .tab")];
    if (tabs.length !== 5) throw new Error("tabs: " + tabs.length);
    if (tabs.some((x) => x.dataset.route === "/live")) throw new Error("Live tab still present");
    for (const r of ["/today", "/trips", "/alerts", "/settings"]) if (!tabs.some((x) => x.dataset.route === r)) throw new Error("missing tab " + r);
  });

  console.log(errors.length ? "\nERRORS:\n" + errors.join("\n") : "\nUI SMOKE: ALL PASS");
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error("HARNESS CRASH", e); process.exit(2); });
