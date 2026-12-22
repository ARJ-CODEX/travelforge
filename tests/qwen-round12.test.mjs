/* TravelForge Qwen round-12 regression tests by A.R.J. */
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

function harness() {
  const start = app.indexOf("function validStateShape");
  const end = app.indexOf("var saveTimer", start);
  assert.ok(start > 0 && end > start);
  const store = new Map();
  const toasts = [];
  const ctl = { failSet: false };
  const sandbox = {
    Core, console,
    STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
    CORRUPT_KEY: "travelforge.v1.corrupt-backup",
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { if (ctl.failSet) throw new Error("full"); store.set(k, String(v)); },
      removeItem: (k) => store.delete(k)
    },
    render: () => {}, toast: (m, e) => toasts.push([m, !!e])
  };
  vm.createContext(sandbox);
  vm.runInContext(
    "var corruptBlocked=false,lastPersistedRaw=null,storageDirty=false,state=null," +
    "stateEpoch=0,pendingNotice='',saveFailed=false,saveFailedAt=0," +
    "unsavedWarning=false,saveConflict=false,modalStack=[];\n" +
    app.slice(start, end) +
    "\n;this.__api={adoptRemote,save,get:()=>({corruptBlocked,state,lastPersistedRaw,unsavedWarning})};" ,
    sandbox);
  return { api: sandbox.__api, store, toasts, ctl };
}

const cleanRaw = (title) => JSON.stringify({ trips: [{ id: "t1", title,
  itinerary: [], bookings: [], documents: [], expenses: [], packing: [],
  places: [], notesList: [] }], settings: {} });

test("round12 M1 clean adoption clears sticky corruptBlocked and saving resumes", () => {
  const h = harness();
  // Unreadable remote data that cannot be preserved blocks overwriting.
  h.ctl.failSet = true;
  assert.equal(h.api.adoptRemote("{not json"), false);
  assert.equal(h.api.get().corruptBlocked, true);
  // Another tab then writes clean readable data; adopting it must unblock:
  // the primary key no longer holds the unreadable bytes being protected.
  h.ctl.failSet = false;
  const clean = cleanRaw("Clean from other tab");
  h.store.set("travelforge.v1", clean);
  assert.equal(h.api.adoptRemote(clean), true);
  assert.equal(h.api.get().state.trips[0].title, "Clean from other tab");
  assert.equal(h.api.get().corruptBlocked, false,
    "corruptBlocked must not stick after adopting clean data");
  // A subsequent local edit saves for real, no reload needed.
  h.api.get().state.trips[0].title = "Edited locally";
  assert.equal(h.api.save(), true);
  assert.match(h.store.get("travelforge.v1"), /Edited locally/);
  assert.equal(h.api.get().unsavedWarning, false);
  assert.ok(!h.toasts.some(([m]) => /Storage is full/.test(m)),
    "no misleading storage-full message: " + h.toasts.map(([m]) => m).join(" | "));
});

test("round12 M1 key deletion (null) adoption also clears corruptBlocked", () => {
  const h = harness();
  h.ctl.failSet = true;
  assert.equal(h.api.adoptRemote("{not json"), false);
  assert.equal(h.api.get().corruptBlocked, true);
  h.ctl.failSet = false;
  h.store.delete("travelforge.v1");
  assert.equal(h.api.adoptRemote(null), true);
  assert.equal(h.api.get().corruptBlocked, false,
    "nothing left to protect once the primary key is gone");
  h.api.get().state.trips.push({ id: "t9", title: "Fresh", itinerary: [],
    bookings: [], documents: [], expenses: [], packing: [], places: [],
    notesList: [] });
  assert.equal(h.api.save(), true);
  assert.match(h.store.get("travelforge.v1"), /Fresh/);
});

test("round12 M1 neighbours: unreadable/over-limit still block, preserved copy kept", () => {
  // Over-limit with preservation impossible still blocks.
  let h = harness();
  const trips = Array.from({ length: Core.LIMITS.trips + 1 }, (_, i) => ({
    id: "t" + i, title: "T" + i, itinerary: [], bookings: [], documents: [],
    expenses: [], packing: [], places: [], notesList: [] }));
  const overRaw = JSON.stringify({ trips, settings: {} });
  h.ctl.failSet = true;
  assert.equal(h.api.adoptRemote(overRaw), true);
  assert.equal(h.api.get().corruptBlocked, true,
    "over-limit original that could not be preserved stays protected");
  // Over-limit preserved, then clean adoption: preserved copy is not deleted.
  h = harness();
  assert.equal(h.api.adoptRemote(overRaw), true);
  assert.equal(h.api.get().corruptBlocked, false);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), overRaw);
  const clean = cleanRaw("Clean");
  h.store.set("travelforge.v1", clean);
  assert.equal(h.api.adoptRemote(clean), true);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"), overRaw,
    "clean adoption must not delete the preserved original");
});
