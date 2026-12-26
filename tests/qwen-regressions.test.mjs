/* TravelForge Qwen-review regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8");

test("locale-en packaged everywhere and SW cache bumped, no SW in Android stage", () => {
  assert.match(read("sw.js"), /travelforge-v10/);
  assert.match(read("sw.js"), /locale-en\.js/);
  const stage = read("mobile/scripts/stage-web.mjs");
  assert.match(stage, /"locale-en\.js"/);
  assert.doesNotMatch(stage, /"sw\.js"/);
  const desktop = JSON.parse(read("desktop/package.json"));
  assert.ok(desktop.build.files.includes("../locale-en.js"));
  const mobile = JSON.parse(read("mobile/package.json"));
  assert.ok(mobile.dependencies["@capacitor/filesystem"]);
  assert.ok(mobile.dependencies["@capacitor/share"]);
});

test("Android native export/print, INTERNET patch, adaptive icon, unsigned CI naming", () => {
  const app = read("app.js");
  assert.match(app, /plugins\.Filesystem\.writeFile/);
  assert.match(app, /plugins\.Share\.share/);
  assert.match(app, /travelforge-trip-summary\.html/);
  assert.match(app, /!isNative\(\) && "serviceWorker"/);
  const wf = read(".github/workflows/android.yml");
  assert.match(wf, /patch-android\.mjs/);
  assert.match(wf, /adaptive-icon/);
  assert.match(wf, /ic_launcher_foreground/);
  assert.match(wf, /unsigned-test-build/);
  assert.match(wf, /sha256sum/);
  assert.match(read("mobile/scripts/patch-android.mjs"), /INTERNET/);
});

test("Windows asar root beside main.js and fail-closed-once close", () => {
  const main = read("desktop/main.js");
  assert.match(main, /existsSync\(path\.join\(__dirname, "index\.html"\)\)/);
  assert.match(main, /exitCheckFailed/);
  assert.match(main, /__arjRequestExit\(\) : null/);
  assert.match(main, /ok === null/);
});

test("storage-full delete, corrupt quarantine UI, toast undo, IME, Back modal warning", () => {
  const app = read("app.js");
  assert.match(app, /withUndoOrConfirm/);
  assert.match(app, /Delete without undo/);
  assert.match(app, /Preserved unreadable data/);
  assert.match(app, /Download preserved data/);
  assert.match(app, /!force && saveFailed && Date\.now\(\) - saveFailedAt < 1000/);
  assert.match(app, /compositionstart/);
  assert.match(app, /event\.isComposing/);
  assert.match(app, /modalStack\.some\(function \(e\) \{ return e\.dirty; \}\)/);
});

test("ICS folding is octet-based and never splits characters", () => {
  const trip = Core.sanitizeTrip({
    id: "t1", title: "Trip", startDate: "2027-03-10", endDate: "2027-03-12",
    timezone: "Europe/Lisbon",
    itinerary: [{ id: "i1", title: "é".repeat(80) + "✈".repeat(40),
      date: "2027-03-10", time: "09:00", endTime: "10:00", location: "L".repeat(90) }],
    bookings: [], documents: [], expenses: [], packing: [], places: [], notesList: []
  }, Object.create(null));
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  for (const line of ics.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 75, "line over 75 octets: " + line);
    assert.ok(!line.includes("\uFFFD"));
  }
  assert.ok(ics.replace(/\r\n /g, "").includes("é".repeat(80)));
});

test("tight-transfer warnings are capped", () => {
  const items = [];
  for (let i = 0; i < 200; i++) {
    const start = i * 20;
    const fmt = (m) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
    items.push({ id: "i" + i, title: "Item " + i, date: "2027-03-10",
      time: fmt(start), endTime: fmt(start + 10) });
  }
  const trip = Core.sanitizeTrip({ id: "t1", title: "T", startDate: "2027-03-10",
    endDate: "2027-03-10", timezone: "UTC", itinerary: items, bookings: [],
    documents: [], expenses: [], packing: [], places: [], notesList: [] }, Object.create(null));
  assert.ok(Core.itineraryWarnings(trip).length <= 50);
});

test("print is dark on white", () => {
  const css = read("style.css");
  const print = css.slice(css.indexOf("@media print"));
  assert.match(print, /background:#fff/);
  assert.match(print, /color:#111/);
});

test("round2 B1 drawer sidebar sits above backdrop on mobile", () => {
  const css = read("style.css");
  const backdropZ = Number(css.match(/\.backdrop\{[^}]*z-index:(\d+)/)[1]);
  const mobile = css.slice(css.indexOf("@media (max-width:820px)"));
  const sidebarZ = Number(mobile.match(/\.sidebar\{[^}]*z-index:(\d+)/)[1]);
  assert.ok(sidebarZ > backdropZ, "sidebar " + sidebarZ + " must exceed backdrop " + backdropZ);
});

test("round2 I1 over-limit quarantine failure blocks overwrite, honest notice", () => {
  const app = read("app.js");
  assert.match(app, /var overLimitPreserved = preserveCorrupt\(raw\);/);
  assert.match(app, /corruptBlocked = !overLimitPreserved;/);
  assert.match(app, /complete original could not be preserved/);
});

test("round2 I2 delete toasts only after successful save, with rollback", () => {
  const app = read("app.js");
  assert.match(app, /var previousTrips = state\.trips;[\s\S]*?if \(!save\(\)\) \{[\s\S]*?state\.trips = previousTrips/);
  assert.match(app, /var previousItems = trip\[config\.key\][\s\S]*?if \(!save\(\)\) \{[\s\S]*?trip\[config\.key\] = previousItems/);
  assert.match(app, /var previousState = state;[\s\S]*?if \(!save\(\)\) \{[\s\S]*?state = previousState/);
});

test("round2 M1 focus restore matches aria-label exactly, no selector injection", () => {
  const app = read("app.js");
  assert.doesNotMatch(app, /querySelector\('\[aria-label="/);
  assert.match(app, /el\.getAttribute\("aria-label"\) === ariaLabel/);
});

test("round2 M2 guide array body renders as separate paragraphs", () => {
  const app = read("app.js");
  assert.match(app, /Array\.isArray\(section\.body\) \? section\.body : \[section\.body\]/);
  assert.doesNotMatch(app, /h\("p", \{ text: section\.body \}\)/);
});

test("round2 M13 duplicate travelers/split names deduped, no double share", () => {
  const trip = Core.sanitizeTrip({
    id: "t1", title: "T", startDate: "2027-03-10", endDate: "2027-03-12", timezone: "UTC",
    budgetAmount: 0, budgetCurrency: "EUR", travelers: ["Alex", "Alex", "Sam"],
    itinerary: [], bookings: [], documents: [], packing: [], places: [], notesList: [],
    expenses: [{ id: "e1", description: "Dinner", amount: 90, currency: "EUR",
      paidBy: "Alex", splitAmong: ["Alex", "Alex", "Sam"] }]
  }, Object.create(null));
  assert.deepEqual(trip.travelers, ["Alex", "Sam"]);
  assert.deepEqual(trip.expenses[0].splitAmong, ["Alex", "Sam"]);
  const split = Core.expenseSplit(trip);
  const bal = Object.fromEntries(split.balances.map((b) => [b.name, b.balance]));
  assert.equal(bal.Alex, 45);
  assert.equal(bal.Sam, -45);
  // Even unsanitized duplicates reaching expenseSplit charge one share.
  trip.expenses[0].splitAmong = ["Alex", "Alex", "Sam"];
  const bal2 = Object.fromEntries(Core.expenseSplit(trip).balances.map((b) => [b.name, b.balance]));
  assert.equal(bal2.Alex, 45);
});

test("Android share passes the file via files:[uri], not url text (behavioral)", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("/* ---------- Navigation", start);
  assert.ok(start > 0 && end > start, "download block found");
  const shared = [];
  const window = { Capacitor: { isNativePlatform: () => true, Plugins: {
    Filesystem: { writeFile: async () => ({ uri: "file:///cache/export.json" }) },
    Share: { share: async (arg) => { shared.push(arg); } }
  } } };

  const sandbox = { window, toast: () => {}, h: () => ({}), trackOperation: (p) => p,
    document: { body: { appendChild() {} } }, Blob, URL, setTimeout };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__download = download;", sandbox);
  sandbox.__download("trip.json", "{}", "application/json");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(shared.length, 1);
  assert.deepEqual([...shared[0].files], ["file:///cache/export.json"]);
  assert.equal("url" in shared[0], false, "url would share the cache path as text");
});

/* ---- Round 3 ---- */
function extractHelpers(extra) {
  const app = read("app.js");
  const start = app.indexOf("function validStateShape");
  const end = app.indexOf("function loadState", start);
  const adoptStart = app.indexOf("function adoptRemote");
  const adoptEnd = app.indexOf("function save()", adoptStart);
  assert.ok(start > 0 && end > start && adoptStart > 0 && adoptEnd > adoptStart);
  const store = new Map(Object.entries(extra.store || {}));
  const toasts = [];
  const sandbox = {
    Core, console,
    STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
    CORRUPT_KEY: "travelforge.v1.corrupt-backup",
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { if (extra.failSet) throw new Error("full"); store.set(k, String(v)); },
      removeItem: (k) => store.delete(k)
    },
    render: () => {}, toast: (m, e) => toasts.push([m, !!e])
  };
  const epochStart = app.indexOf("function staleEpoch");
  const epochEnd = app.indexOf("var state = loadState", epochStart);
  assert.ok(epochStart > 0 && epochEnd > epochStart);
  vm.createContext(sandbox);
  vm.runInContext(
    "var corruptBlocked=false,lastPersistedRaw=null,storageDirty=false,state=null,stateEpoch=0;\n" +
    app.slice(epochStart, epochEnd) +
    app.slice(start, end) + app.slice(adoptStart, adoptEnd) +
    "\n;this.__api={adoptRemote,deletePreservedCopy,replaceTripById,staleEpoch,inspectRawState," +
    "get:()=>({corruptBlocked,lastPersistedRaw,state,stateEpoch}),setState:(v)=>{state=v;}};",
    sandbox);
  return { api: sandbox.__api, store, toasts };
}

test("round3 C2 export success toast only after share completes, cancel is honest", async () => {
  const app = read("app.js");
  const start = app.indexOf("function isNative()");
  const end = app.indexOf("/* ---------- Navigation", start);
  for (const [shareImpl, expectOk, expectToast] of [
    [async () => { throw new Error("Share canceled"); }, false, /Export cancelled/],
    [async () => ({}), true, /Backup exported/]
  ]) {
    const toasts = [];
    const window = { Capacitor: { isNativePlatform: () => true, Plugins: {
      Filesystem: { writeFile: async () => ({ uri: "file:///cache/b.json" }) },
      Share: { share: shareImpl } } } };
    const sandbox = { window, toast: (m) => toasts.push(m), h: () => ({}), trackOperation: (p) => p,
      document: { body: { appendChild() {} } }, Blob, URL, setTimeout };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) +
      "\n;this.__download=download;this.__exportFile=exportFile;", sandbox);
    assert.equal(await sandbox.__download("b.json", "{}", "application/json"), expectOk);
    sandbox.__exportFile("b.json", "{}", "application/json", "Backup exported.");
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.ok(toasts.some((t) => expectToast.test(t)), toasts.join(" | "));
    if (!expectOk) assert.ok(!toasts.some((t) => /Backup exported/.test(t)),
      "cancelled export must not toast success");
  }
  // No export call site toasts success synchronously after download().
  assert.doesNotMatch(app, /download\("[^"]+",[^\n]*\);\s*\n?\s*toast\("[^"]*exported/);
});

test("round3 C3 adoptRemote unreadable/over-limit never silently overwrites", () => {
  // Unreadable + preservation impossible -> blocked, not adopted.
  let h = extractHelpers({ failSet: true });
  assert.equal(h.api.adoptRemote("{not json"), false);
  assert.equal(h.api.get().corruptBlocked, true);
  assert.ok(h.toasts.some(([m, e]) => e && /will not overwrite/.test(m)));
  // Over-limit -> complete original preserved, truncated load reported.
  const trips = Array.from({ length: Core.LIMITS.trips + 1 }, (_, i) => ({
    id: "t" + i, title: "T" + i, itinerary: [], bookings: [], documents: [],
    expenses: [], packing: [], places: [], notesList: [] }));
  const raw = JSON.stringify({ trips, settings: {} });
  h = extractHelpers({});
  assert.equal(h.api.adoptRemote(raw), true);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), raw);
  assert.equal(h.api.get().state.trips.length, Core.LIMITS.trips);
  assert.equal(h.api.get().corruptBlocked, false);
  assert.ok(h.toasts.some(([m, e]) => e && /complete original was preserved/.test(m)));
  // Valid JSON, trips present but none readable -> unreadable, not empty.
  h = extractHelpers({});
  assert.equal(h.api.adoptRemote(JSON.stringify({ trips: [42], settings: {} })), false);
  assert.ok(h.store.has("travelforge.v1.corrupt-backup"));
});

test("round3 C4 delete preserved copy does not blindly unlock overwrite", () => {
  // Primary is different unreadable data: it gets preserved in the freed slot.
  let h = extractHelpers({ store: {
    "travelforge.v1": "{primary-bad", "travelforge.v1.corrupt-backup": "{old-bad" } });
  let r = h.api.deletePreservedCopy("{old-bad");
  assert.equal(r.ok, true); assert.equal(r.blocked, false);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), "{primary-bad");
  // Primary is the same bytes just deleted: stay blocked until reload.
  h = extractHelpers({ store: {
    "travelforge.v1": "{same-bad", "travelforge.v1.corrupt-backup": "{same-bad" } });
  r = h.api.deletePreservedCopy("{same-bad");
  assert.equal(r.blocked, true);
  assert.equal(h.api.get().corruptBlocked, true);
  assert.match(r.message, /Reload/);
  // Primary readable: unlock is fine.
  h = extractHelpers({ store: {
    "travelforge.v1": JSON.stringify({ trips: [], settings: {} }),
    "travelforge.v1.corrupt-backup": "{old-bad" } });
  r = h.api.deletePreservedCopy("{old-bad");
  assert.equal(r.blocked, false);
  assert.equal(h.store.has("travelforge.v1.corrupt-backup"), false);
});

test("round3 I5 goBack closes drawer and guards dirty settings", () => {
  const app = read("app.js");
  const start = app.indexOf("function settingsDirty()");
  const end = app.indexOf('window.addEventListener("popstate"', start);
  assert.ok(start > 0 && end > start);
  function harness({ drawerOpen, dirty }) {
    const calls = [];
    const sandbox = {
      modalStack: [], historyDepth: 1, view: { name: "data" },
      state: { settings: { homeCurrency: "EUR", reduceMotion: false } },
      $: () => ({ hidden: !drawerOpen }),
      closeDrawer: () => calls.push("closeDrawer"),
      requestCloseModal: () => calls.push("modal"),
      navigate: () => calls.push("navigate"),
      history: { back: () => calls.push("history.back") },
      document: { getElementById: () => dirty
        ? { value: "USD", closest: () => null } : null },
      window: { __arjShowDiscard: (cb) => { calls.push("discard"); sandbox.__cb = cb; } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__goBack=goBack;", sandbox);
    return { sandbox, calls };
  }
  let h = harness({ drawerOpen: true, dirty: false });
  h.sandbox.__goBack();
  assert.deepEqual(h.calls, ["closeDrawer"]);
  h = harness({ drawerOpen: false, dirty: true });
  h.sandbox.__goBack();
  assert.deepEqual(h.calls, ["discard"], "dirty settings must not navigate away silently");
  h.sandbox.__cb();
  assert.deepEqual(h.calls, ["discard", "history.back"]);
  h = harness({ drawerOpen: false, dirty: false });
  h.sandbox.__goBack();
  assert.deepEqual(h.calls, ["history.back"]);
});

test("round3 I15 replacing a deleted trip fails instead of trips[-1] false save", () => {
  const h = extractHelpers({});
  h.api.setState({ trips: [{ id: "a", title: "A" }] });
  assert.equal(h.api.replaceTripById({ id: "gone", title: "G" }), false);
  assert.equal(h.api.get().state.trips.length, 1);
  assert.equal("-1" in h.api.get().state.trips, false);
  assert.equal(h.api.replaceTripById({ id: "a", title: "A2" }), true);
  assert.equal(h.api.get().state.trips[0].title, "A2");
  const app = read("app.js");
  assert.equal((app.match(/if \(!replaceTripById\(clean\)\)/g) || []).length, 2);
  assert.match(app, /so this change was NOT saved/);
});

test("round3 I9 split expense without Paid by is not silently settled", () => {
  const trip = Core.sanitizeTrip({
    id: "t1", title: "T", startDate: "2027-03-10", endDate: "2027-03-12", timezone: "UTC",
    budgetAmount: 0, budgetCurrency: "EUR", travelers: ["Alex", "Sam"],
    itinerary: [], bookings: [], documents: [], packing: [], places: [], notesList: [],
    expenses: [{ id: "e1", description: "Dinner", amount: 90, currency: "EUR",
      paidBy: "", splitAmong: ["Alex", "Sam"] }]
  }, Object.create(null));
  const split = Core.expenseSplit(trip);
  assert.equal(split.unassigned.length, 1);
  assert.equal(split.unassigned[0].description, "Dinner");
  assert.equal(split.settlements.length, 0);
  assert.equal(split.hasSplit, true);
  const report = Core.expenseReportText(trip);
  assert.match(report, /Not settled \(no Paid by/);
  assert.doesNotMatch(report, /Everyone is settled/);
  const app = read("app.js");
  assert.match(app, /split\.unassigned\.length/);
  assert.match(app, /NOT included in /);
});

test("round4 B1 checkbox re-render keeps scroll position and focus", () => {
  const app = read("app.js");
  const start = app.indexOf("function renderKeepingFocus(");
  const end = app.indexOf("function renderDashboard(", start);
  assert.ok(start > 0 && end > start);
  const calls = [];
  const el = { getAttribute: () => "Packed: Socks",
    focus: (opts) => calls.push(["focus", opts]) };
  const sandbox = {
    render: () => calls.push(["render-scroll-top"]),
    document: { querySelectorAll: () => [el],
      getElementById: (id) => id === "main"
        ? { get scrollTop() { return 640; },
            set scrollTop(y) { calls.push(["scrollTo", 0, y]); } } : null }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__rkf=renderKeepingFocus;", sandbox);
  sandbox.__rkf("Packed: Socks");
  assert.equal(JSON.stringify(calls), JSON.stringify([["render-scroll-top"],
    ["focus", { preventScroll: true }], ["scrollTo", 0, 640]]));
});

test("round4 B2 export success toast is not swallowed by an earlier save failure", () => {
  const app = read("app.js");
  const start = app.indexOf("function toast(");
  const end = app.indexOf("function secretText(", start);
  assert.ok(start > 0 && end > start);
  const shown = [];
  const root = { children: [], appendChild(t) { this.children.push(t); } };
  const sandbox = {
    saveFailed: true, saveFailedAt: Date.now(),
    $: () => root,
    h: (tag, attrs, children) => ({ message: children && children[0],
      appendChild() {}, remove() {} }),
    setTimeout: () => 0
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__toast=toast;", sandbox);
  sandbox.__toast("Saved.");
  assert.equal(root.children.length, 0, "false success after failed save stays suppressed");
  sandbox.saveFailed = true;
  sandbox.__toast("Backup exported.", false, null, null, true);
  assert.equal(root.children.length, 1, "unrelated export confirmation must show");
  assert.equal(root.children[0].message, "Backup exported.");
  assert.match(app, /toast\(successMessage, false, null, null, true\)/);
});

test("round4 B6 all-day ICS includes the check-out day (exclusive DTEND)", () => {
  const trip = Core.sanitizeTrip({
    id: "t1", title: "T", startDate: "2027-03-10", endDate: "2027-03-12", timezone: "UTC",
    itinerary: [{ id: "i1", title: "Free day", date: "2027-03-12", time: "" }],
    bookings: [{ id: "b1", provider: "Hotel", type: "Hotel",
      startDate: "2027-03-10", endDate: "2027-03-12" }],
    documents: [], expenses: [], packing: [], places: [], notesList: []
  }, Object.create(null));
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20270310"));
  assert.equal((ics.match(/DTEND;VALUE=DATE:20270313/g) || []).length, 2,
    "hotel check-out day and single all-day item both end exclusively on 13th");
});

/* ---- Round 5 ---- */
test("round5 F1 confirming Discard settings does not show the dialog twice", () => {
  const app = read("app.js");
  const start = app.indexOf("function settingsDirty()");
  const end = app.indexOf('document.addEventListener("keydown"', start);
  assert.ok(start > 0 && end > start);
  const calls = [];
  let popstateHandler = null;
  const sandbox = {
    modalStack: [], historyDepth: 1, view: { name: "data" },
    state: { settings: { homeCurrency: "EUR", reduceMotion: false } },
    $: () => ({ hidden: true }),
    closeDrawer: () => calls.push("closeDrawer"),
    requestCloseModal: () => calls.push("modal"),
    navigate: () => calls.push("navigate"),
    render: () => calls.push("render"),
    history: { back: () => { calls.push("history.back");
      // Browser fires popstate while the dirty settings form is still in DOM.
      popstateHandler({ state: { tf: true, view: { name: "dashboard" } } }); },
      pushState: () => calls.push("pushState") },
    document: { getElementById: () => ({ value: "USD", closest: () => null }) },
    window: { __arjShowDiscard: (cb) => { calls.push("discard"); sandbox.__cb = cb; },
      addEventListener: (name, fn) => { if (name === "popstate") popstateHandler = fn; } }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__goBack=goBack;", sandbox);
  sandbox.__goBack();
  assert.deepEqual(calls, ["discard"]);
  sandbox.__cb(); /* user confirms Discard */
  assert.deepEqual(calls, ["discard", "history.back", "render"],
    "one Discard dialog, then navigation — no second dialog");
});

test("round5 F2 import preview reports per-list truncation over 2000", () => {
  const packing = Array.from({ length: Core.LIMITS.itemsPerList + 5 },
    (_, i) => ({ id: "p" + i, name: "Item " + i }));
  const raw = { trips: [{ id: "t1", title: "Big", packing,
    itinerary: [], bookings: [], documents: [], expenses: [], places: [], notesList: [] }],
    settings: {} };
  const imported = Core.parseImport(JSON.stringify(raw));
  assert.equal(imported.trips[0].packing.length, Core.LIMITS.itemsPerList);
  const report = Core.importLimitReport(raw, imported);
  assert.equal(report.rawTrips, 1);
  assert.equal(report.droppedTrips, 0);
  assert.equal(report.truncatedLists.length, 1);
  assert.equal(report.truncatedLists[0].list, "packing");
  assert.equal(report.truncatedLists[0].raw, Core.LIMITS.itemsPerList + 5);
  assert.equal(report.droppedItems, 5);
  const app = read("app.js");
  assert.match(app, /importLimitReport\(rawImport, imported\)/);
  assert.match(app, /will NOT be imported/);
});

test("round5 F3 partial corrupt trips are quarantined, not silently deleted", () => {
  const good = { id: "t1", title: "Good", itinerary: [], bookings: [],
    documents: [], expenses: [], packing: [], places: [], notesList: [] };
  const raw = JSON.stringify({ trips: [good, 42, { id: "t2" }], settings: {} });
  // Adopting from another tab: readable trip loads, original preserved.
  let h = extractHelpers({});
  assert.equal(h.api.adoptRemote(raw), true);
  assert.equal(h.api.get().state.trips.length, 1);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), raw,
    "complete original with unreadable trips must be quarantined");
  assert.ok(h.toasts.some(([m, e]) => e && /unreadable trip/.test(m)));
  // Preservation impossible -> overwrite blocked.
  h = extractHelpers({ failSet: true });
  assert.equal(h.api.adoptRemote(raw), true);
  assert.equal(h.api.get().corruptBlocked, true);
  // Deleting an older preserved copy must not unlock overwriting partial data.
  h = extractHelpers({ store: {
    "travelforge.v1": raw, "travelforge.v1.corrupt-backup": "{old-bad" } });
  const r = h.api.deletePreservedCopy("{old-bad");
  assert.equal(r.blocked, false);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), raw,
    "partial-corrupt primary preserved in the freed slot");
  // Load path carries the same guard.
  const app = read("app.js");
  assert.match(app, /partial corruption: readable trips\/items load/i);
  assert.match(app, /Some saved trips or items could not be read/);
});

test("round5 P1 Capacitor Share files API: declared v7 supports files, CACHE is shareable", () => {
  const mobile = JSON.parse(read("mobile/package.json"));
  const shareRange = mobile.dependencies["@capacitor/share"];
  // files: string[] exists since @capacitor/share 4.1.0; declared ^7 is fine.
  const major = Number(shareRange.replace(/[^0-9.]/g, "").split(".")[0]);
  assert.ok(major >= 5, "share plugin must support files[]: " + shareRange);
  assert.equal(mobile.dependencies["@capacitor/core"], shareRange,
    "plugin and core majors stay aligned");
  // Capacitor apps may share from the cache folder by default (FileProvider
  // file_paths.xml in the generated template); exports must write there.
  const app = read("app.js");
  assert.match(app, /directory: "CACHE"/);
  assert.match(app, /Share\.share\(\{ title: filename, files: \[written\.uri\] \}\)/);
});

/* ---- Round 6 ---- */
test("round6 F1 stale modal closure after remote adoption cannot false-succeed", () => {
  const h = extractHelpers({});
  const trip = { id: "t1", title: "Trip", itinerary: [], bookings: [],
    documents: [], expenses: [], packing: [], places: [], notesList: [] };
  h.api.setState({ trips: [trip], settings: {} });
  const epochAtOpen = h.api.get().stateEpoch;
  assert.equal(h.api.staleEpoch(epochAtOpen, "change"), false,
    "no remote change yet: submit/delete may proceed");
  // Another tab writes; this tab adopts it while the modal stays open.
  const remote = JSON.stringify({ trips: [{ ...trip, title: "Renamed elsewhere" }],
    settings: {} });
  assert.equal(h.api.adoptRemote(remote), true);
  assert.ok(h.api.get().stateEpoch > epochAtOpen, "adoption bumps the epoch");
  assert.equal(h.api.staleEpoch(epochAtOpen, "change"), true,
    "stale submit must be refused, not applied to the detached trip");
  assert.ok(h.toasts.some(([m, e]) => e && /was NOT saved/.test(m)));
  assert.equal(h.api.get().state.trips[0].title, "Renamed elsewhere",
    "remote data untouched by the refused stale submit");
  // Every modal submit/delete path captures and checks the epoch.
  const app = read("app.js");
  assert.ok((app.match(/staleEpoch\(epochAtOpen/g) || []).length >= 4,
    "item form, trip form, item delete, trip delete all guarded");
  assert.ok((app.match(/var epochAtOpen = stateEpoch;/g) || []).length >= 4);
});

test("round6 F3 loading the sample twice never duplicates child ids", () => {
  const app = read("app.js");
  const start = app.indexOf("function loadSample()");
  const end = app.indexOf("/* ---------- Guide and Data", start);
  assert.ok(start > 0 && end > start);
  const sandbox = { Core, state: { trips: [] },
    save: () => true, render: () => {}, toast: () => {} };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__loadSample = loadSample;", sandbox);
  sandbox.__loadSample();
  sandbox.__loadSample();
  assert.equal(sandbox.state.trips.length, 2);
  const ids = [];
  for (const t of sandbox.state.trips) {
    ids.push(t.id);
    for (const k of ["itinerary", "bookings", "documents", "expenses",
                     "packing", "places", "notesList"]) {
      for (const item of t[k]) ids.push(item.id);
    }
  }
  assert.equal(new Set(ids).size, ids.length,
    "all trip and child ids unique across both samples: " + ids.join(","));
});

test("round6 F4 item-level partial corruption is quarantined, not silent", () => {
  const raw = JSON.stringify({ trips: [{ id: "t1", title: "Good",
    itinerary: [{ id: "i1", title: "A" }, { id: "i2" }],
    bookings: [{ id: "b1", provider: "H" }, { id: "b2" }, 42],
    documents: [], expenses: [], packing: [], places: [], notesList: [] }],
    settings: {} });
  let h = extractHelpers({});
  const info = h.api.inspectRawState(raw);
  assert.equal(info.droppedTrips, 0);
  assert.equal(info.droppedItems, 3);
  assert.equal(info.partialCorrupt, true);
  assert.equal(h.api.adoptRemote(raw), true);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), raw,
    "complete original with unreadable items must be quarantined");
  assert.ok(h.toasts.some(([m, e]) => e && /unreadable item/.test(m)));
  // Preservation impossible -> overwrite blocked.
  h = extractHelpers({ failSet: true });
  assert.equal(h.api.adoptRemote(raw), true);
  assert.equal(h.api.get().corruptBlocked, true);
  // Clean data: no false partial-corruption.
  const clean = JSON.stringify({ trips: [{ id: "t1", title: "Good",
    itinerary: [{ id: "i1", title: "A" }], bookings: [], documents: [],
    expenses: [], packing: [], places: [], notesList: [] }], settings: {} });
  h = extractHelpers({});
  assert.equal(h.api.inspectRawState(clean).partialCorrupt, false);
  assert.equal(h.api.adoptRemote(clean), true);
  assert.equal(h.store.has("travelforge.v1.corrupt-backup"), false);
  // Import preview counts invalid items too.
  const imported = Core.parseImport(raw);
  const report = Core.importLimitReport(JSON.parse(raw), imported);
  assert.equal(report.invalidItems, 3);
  assert.match(read("app.js"), /could not be read \(missing required fields\)/);
});

test("round6 F5 corruptBlocked state offers download of the unreadable original", () => {
  const app = read("app.js");
  assert.match(app, /if \(corruptBlocked\) \{/);
  assert.match(app, /Saving is blocked to protect unreadable data/);
  assert.match(app, /Download unreadable saved data/);
  assert.match(app, /primaryRaw !== corruptRaw/,
    "download offered exactly when no preserved copy covers the primary");
  assert.match(app, /download\("travelforge-unreadable-saved-data\.json", primaryRaw\)/);
});

test("round6 F7 booking cost currency never silently defaults to USD", () => {
  const trip = Core.sanitizeTrip({ id: "t", title: "T",
    budget: { amount: 100, currency: "EUR" },
    bookings: [
      { id: "b1", provider: "H", cost: 50, currency: "" },
      { id: "b2", provider: "H2", cost: 60, currency: "EU" },
      { id: "b3", provider: "H3", cost: 70, currency: "USD" }],
    expenses: [{ id: "e1", description: "x", amount: 5, currency: "" }],
    itinerary: [], documents: [], packing: [], places: [], notesList: []
  }, Object.create(null));
  assert.deepEqual(trip.bookings.map((b) => b.currency), ["EUR", "EUR", "USD"],
    "missing/invalid falls back to budget currency; valid currency kept");
  assert.equal(trip.expenses[0].currency, "EUR");
  // The form itself refuses a cost with a missing/invalid currency.
  assert.match(read("app.js"),
    /Currency must be a 3-letter code, for example EUR, when a cost is entered/);
});

/* ---- Round 7 ---- */
test("round7 F1 editing an item keeps sibling ids (and Reveal state) stable", () => {
  const app = read("app.js");
  const start = app.indexOf("function openItemForm");
  const end = app.indexOf("function required(", start);
  assert.ok(start > 0 && end > start);
  const trip = Core.sanitizeTrip({ id: "t1", title: "Trip",
    itinerary: [{ id: "it1", title: "A" }],
    bookings: [{ id: "bk1", provider: "H1", confirmation: "SECRET1" },
               { id: "bk2", provider: "H2", confirmation: "SECRET2" }],
    documents: [{ id: "doc1", name: "Passport", reference: "X123" }],
    expenses: [], packing: [], places: [], notesList: [] }, Object.create(null));
  const other = Core.sanitizeTrip({ id: "t2", title: "Other", itinerary: [],
    bookings: [{ id: "bk9", provider: "H9" }], documents: [], expenses: [],
    packing: [], places: [], notesList: [] }, Object.create(null));
  let modalOpts = null;
  const sandbox = { Core, stateEpoch: 0,
    state: { trips: [trip, other], settings: {} },
    openModal: (o) => { modalOpts = o; },
    staleEpoch: () => false, save: () => true, render: () => {}, toast: () => {},
    replaceTripById: (clean) => {
      const i = sandbox.state.trips.findIndex((t) => t.id === clean.id);
      if (i < 0) return false;
      sandbox.state.trips[i] = clean; return true;
    } };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__openItemForm = openItemForm;", sandbox);
  const config = { key: "bookings", singular: "booking", prefix: "bk",
    fields: [], defaults: () => ({}),
    fromValues: (v) => ({ provider: v.provider, confirmation: v.confirmation }) };
  sandbox.__openItemForm(trip, config, trip.bookings[0]);
  modalOpts.onSubmit({ provider: "H1 renamed", confirmation: "SECRET1" });
  const after = sandbox.state.trips[0];
  assert.equal(after.bookings[0].id, "bk1", "edited item keeps its id");
  assert.equal(after.bookings[0].provider, "H1 renamed");
  assert.equal(after.bookings[1].id, "bk2",
    "sibling booking id must not regenerate (Reveal is keyed by id)");
  assert.equal(after.documents[0].id, "doc1", "sibling document id stable");
  assert.equal(after.itinerary[0].id, "it1", "sibling itinerary id stable");
  assert.equal(sandbox.state.trips[1].bookings[0].id, "bk9", "other trip untouched");
});

test("round7 F3 import parses the backup text exactly once", () => {
  const text = JSON.stringify({ trips: [{ id: "t1", title: "Big",
    packing: [{ id: "p1", name: "A" }], itinerary: [], bookings: [],
    documents: [], expenses: [], places: [], notesList: [] }], settings: {} });
  const realParse = JSON.parse;
  let parses = 0;
  JSON.parse = (...args) => { parses++; return realParse(...args); };
  let detailed;
  try { detailed = Core.parseImportDetailed(text); }
  finally { JSON.parse = realParse; }
  assert.equal(parses, 1, "one JSON.parse for the whole import preview path");
  assert.equal(detailed.state.trips.length, 1);
  assert.equal(detailed.raw.trips[0].packing.length, 1,
    "raw object handed to importLimitReport without re-parsing");
  const report = Core.importLimitReport(detailed.raw, detailed.state);
  assert.equal(report.rawTrips, 1);
  assert.equal(Core.parseImport(text).trips.length, 1, "parseImport API unchanged");
  const app = read("app.js");
  assert.match(app, /Core\.parseImportDetailed\(text\)/);
  assert.doesNotMatch(app, /importLimitReport\(JSON\.parse/);
});

test("round7 F4 adoptRemote keeps modal focus and unsaved settings draft", () => {
  const app = read("app.js");
  const start = app.indexOf("function validStateShape");
  const end = app.indexOf("function loadState", start);
  const adoptStart = app.indexOf("function adoptRemote");
  const adoptEnd = app.indexOf("function save()", adoptStart);
  assert.ok(start > 0 && adoptStart > 0);
  const focusLog = [], scrollLog = [];
  const modalInput = { isConnected: true,
    focus: () => focusLog.push("modal-input") };
  let currencyEl = { value: "EUR", closest: () => ({ querySelector: () => motionEl }) };
  let motionEl = { checked: true };
  const sandbox = { Core, console,
    STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
    CORRUPT_KEY: "travelforge.v1.corrupt-backup",
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    modalStack: [{ dirty: true }],
    settingsDirty: () => true,
    document: { activeElement: modalInput,
      getElementById: (id) => id === "modal-root"
        ? { contains: (el) => el === modalInput }
        : id === "home-currency" ? currencyEl
        : id === "main"
          ? { get scrollTop() { return 300; },
              set scrollTop(y) { scrollLog.push(y); } } : null },
    /* render() rebuilds <main>: settings inputs are recreated from adopted
       state and focus/scroll are reset — simulate exactly that. */
    render: () => {
      motionEl = { checked: false };
      currencyEl = { value: "USD",
        closest: () => ({ querySelector: () => motionEl }),
        focus: () => focusLog.push("currency") };
      focusLog.push("main"); scrollLog.push(0);
    },
    toast: () => {} };
  vm.createContext(sandbox);
  vm.runInContext(
    "var corruptBlocked=false,lastPersistedRaw=null,storageDirty=false,state=null,stateEpoch=0;\n" +
    app.slice(start, end) + app.slice(adoptStart, adoptEnd) +
    "\n;this.__adoptRemote = adoptRemote; this.__getState = () => state;",
    sandbox);
  const remote = JSON.stringify({ trips: [{ id: "t1", title: "Remote",
    itinerary: [], bookings: [], documents: [], expenses: [], packing: [],
    places: [], notesList: [] }],
    settings: { homeCurrency: "USD", reduceMotion: false } });
  assert.equal(sandbox.__adoptRemote(remote), true);
  assert.equal(sandbox.__getState().trips[0].title, "Remote", "remote data adopted");
  assert.equal(currencyEl.value, "EUR",
    "unsaved settings draft survives the adoption re-render");
  assert.equal(motionEl.checked, true, "unsaved reduce-motion draft survives");
  assert.equal(focusLog[focusLog.length - 1], "modal-input",
    "focus returns to the open modal, not <main>: " + focusLog.join(","));
  assert.equal(scrollLog[scrollLog.length - 1], 300,
    "scroll position restored after adoption");
});

test("round7 F12 toast suppression only covers the immediate false success", () => {
  const app = read("app.js");
  const start = app.indexOf("function toast(");
  const end = app.indexOf("/* Confirmation codes", start);
  assert.ok(start > 0 && end > start);
  const shown = [];
  const sandbox = {
    saveFailed: false, saveFailedAt: 0,
    $: () => ({ children: [], appendChild: (t) => shown.push(t.msg),
      firstChild: null }),
    h: (tag, attrs, children) => ({ msg: children && children[0],
      appendChild() {}, remove() {} }),
    setTimeout: () => {} };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__toast = toast;", sandbox);
  /* Same-change false success right after a failed save: still suppressed. */
  sandbox.saveFailed = true; sandbox.saveFailedAt = Date.now();
  sandbox.__toast("Changes saved.");
  assert.deepEqual(shown, [], "immediate false success stays suppressed");
  /* Unrelated success later: must be shown, not swallowed. */
  sandbox.saveFailed = true; sandbox.saveFailedAt = Date.now() - 60000;
  sandbox.__toast("Sample trip added.");
  assert.deepEqual(shown, ["Sample trip added."],
    "unrelated later success is not swallowed by an old save failure");
  assert.equal(sandbox.saveFailed, false, "stale failure flag cleared");
  /* Errors and forced confirmations always show. */
  sandbox.saveFailed = true; sandbox.saveFailedAt = Date.now();
  sandbox.__toast("Storage is full.", true);
  sandbox.__toast("Backup exported.", false, null, null, true);
  assert.deepEqual(shown.slice(1), ["Storage is full.", "Backup exported."]);
});
