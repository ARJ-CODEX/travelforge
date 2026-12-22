/* TravelForge Qwen round-11 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const app = readFileSync(root + "app.js", "utf8");

test("CSV formula guard covers leading newline and Unicode whitespace", () => {
  const csv = Core.expensesCsv({ expenses: [
    { date: "2027-01-01", category: "Food", description: "\n=2+2", amount: 1,
      currency: "EUR", paidBy: "\r\n+cmd", splitAmong: [], notes: "\u00A0@cmd" },
    { date: "2027-01-02", category: "Food", description: "\n-5", amount: 1,
      currency: "EUR", paidBy: "Alex", splitAmong: [], notes: "plain" }
  ] });
  assert.ok(csv.includes("\"'\n=2+2\""), "newline-hidden formula neutralized");
  assert.ok(csv.includes("\"'\r\n+cmd\""), "CRLF-hidden formula neutralized");
  assert.ok(csv.includes("'\u00A0@cmd"), "NBSP-hidden formula neutralized");
  assert.ok(csv.includes("\"'\n-5\""), "newline-hidden signed formula neutralized");
  const itin = Core.itineraryCsv({ timezone: "UTC", itinerary: [
    { date: "2027-01-01", time: "09:00", endTime: "", type: "Sight",
      title: "\n=HYPERLINK(\"x\")", location: "", notes: "" } ] });
  assert.ok(itin.includes("\"'\n=HYPERLINK"), "itinerary CSV guarded too");
});

test("expense summary rounds to each currency's minor unit (3- and 0-decimal)", () => {
  const trip = Core.sanitizeState({ trips: [{ title: "Kuwait",
    budget: { amount: 10, currency: "KWD" }, travelers: ["A"],
    expenses: [
      { description: "a", amount: 1.234, currency: "KWD", paidBy: "A", category: "Food" },
      { description: "b", amount: 1.234, currency: "KWD", paidBy: "A", category: "Food" },
      { description: "c", amount: 500.4, currency: "JPY", paidBy: "A", category: "Food" },
      { description: "d", amount: 500.4, currency: "JPY", paidBy: "A", category: "Food" }
    ] }] }).trips[0];
  const s = Core.expenseSummary(trip);
  assert.equal(s.byCurrency.KWD, 2.468, "fils kept, not rounded to 2.47");
  assert.equal(s.byCategory.Food.KWD, 2.468);
  assert.equal(s.byPayer.A.KWD, 2.468);
  assert.equal(s.converted, 2.468);
  assert.equal(s.remaining, 7.532);
  assert.equal(s.byCurrency.JPY, 1001, "whole yen");
  assert.doesNotMatch(app, /byCategory\[cat\]\[cur\] \* 100/,
    "app does not re-round category totals to 2 decimals");
});

test("exporting a deleted trip reports honestly instead of throwing on null", () => {
  const start = app.indexOf("function exportTripFile");
  const end = app.indexOf("/* A maximum-size state", start);
  assert.ok(start > 0 && end > start);
  const toasts = [], exports_ = [];
  let renders = 0;
  const sandbox = {
    toast: (m, e) => toasts.push([m, !!e]),
    render: () => { renders++; },
    exportFile: (f, text, type, msg) => exports_.push([f, text, type, msg])
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__exportTripFile = exportTripFile;", sandbox);
  assert.equal(sandbox.__exportTripFile(null, "x.csv", (t) => t.title, "text/csv", "ok"), false);
  assert.equal(exports_.length, 0, "nothing exported for a deleted trip");
  assert.match(toasts[0][0], /no longer exists/);
  assert.equal(toasts[0][1], true);
  assert.equal(renders, 1, "stale select re-rendered");
  assert.equal(sandbox.__exportTripFile({ title: "T" }, "x.csv", (t) => t.title, "text/csv", "ok"), true);
  assert.deepEqual(exports_[0], ["x.csv", "T", "text/csv", "ok"]);
  assert.doesNotMatch(app, /Core\.(expensesCsv|itineraryCsv|itineraryIcs|expenseReportText)\(tripById\(/,
    "no unguarded Data-view export path remains");
});

test("loadState refuses newer-format saved data and preserves the original", () => {
  const start = app.indexOf("function validStateShape");
  const end = app.indexOf("function adoptRemote", start);
  assert.ok(start > 0 && end > start);
  for (const version of [Core.VERSION + 1, String(Core.VERSION + 1)]) {
    const raw = JSON.stringify({ version, trips: [{ title: "Future", futureField: 1 }],
      settings: { homeCurrency: "EUR" } });
    const store = new Map([["travelforge.v1", raw]]);
    const sandbox = {
      Core, console,
      STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
      CORRUPT_KEY: "travelforge.v1.corrupt-backup",
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(
      "var corruptBlocked=false,lastPersistedRaw=null,pendingNotice='';\n" +
      app.slice(start, end) +
      "\n;this.__loadState=loadState;this.__inspect=inspectRawState;" +
      "this.__get=()=>({corruptBlocked,pendingNotice});",
      sandbox);
    assert.equal(sandbox.__inspect(raw), null,
      "other-tab newer data is not adopted (version " + version + ")");
    const loaded = sandbox.__loadState();
    assert.notEqual(loaded.trips[0] && loaded.trips[0].title, "Future",
      "newer data not sanitized into this build");
    assert.equal(store.get("travelforge.v1.corrupt-backup"), raw,
      "complete newer original preserved byte-for-byte");
    assert.match(sandbox.__get().pendingNotice, /could not be read/);
  }
  // Current-version data still loads normally.
  const okRaw = JSON.stringify({ version: Core.VERSION,
    trips: [{ title: "Now" }], settings: {} });
  const store = new Map([["travelforge.v1", okRaw]]);
  const sandbox = { Core, console,
    STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
    CORRUPT_KEY: "travelforge.v1.corrupt-backup",
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  vm.createContext(sandbox);
  vm.runInContext("var corruptBlocked=false,lastPersistedRaw=null,pendingNotice='';\n" +
    app.slice(start, end) + "\n;this.__loadState=loadState;", sandbox);
  assert.equal(sandbox.__loadState().trips[0].title, "Now");
  assert.equal(store.has("travelforge.v1.corrupt-backup"), false);
  // Import string-version bypass closed too.
  assert.throws(() => Core.parseImport(JSON.stringify(
    { app: "TravelForge", version: String(Core.VERSION + 1), trips: [{ title: "T" }] })),
    /newer TravelForge version/);
});
