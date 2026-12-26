/* TravelForge Qwen round-14 regression tests by A.R.J. */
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
const app = read("app.js");

function tripWith(overrides = {}) {
  return Core.sanitizeTrip(Object.assign({
    id: "t1", title: "Test trip", startDate: "2027-03-10", endDate: "2027-03-15",
    timezone: "UTC", budget: { amount: 1000, currency: "EUR" },
    itinerary: [], bookings: [], documents: [], expenses: [], packing: [],
    places: [], notesList: []
  }, overrides), Object.create(null));
}

/* ---- M2: overnight booking with same-day end date ---- */
test("round14 M2 overnight booking exports next-day end, counts one night", () => {
  const trip = tripWith({ bookings: [
    { provider: "Redeye", type: "Flight", startDate: "2027-03-10", startTime: "23:00",
      endDate: "2027-03-10", endTime: "01:00" },
    { provider: "Day trip", type: "Train", startDate: "2027-03-11", startTime: "09:00",
      endDate: "2027-03-11", endTime: "11:00" }
  ] });
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  assert.ok(ics.includes("DTSTART:20270310T230000Z\r\nDTEND:20270311T010000Z"),
    "same-day overnight end rolls to the next day, not a 1-hour event:\n" + ics);
  assert.ok(ics.includes("DTSTART:20270311T090000Z\r\nDTEND:20270311T110000Z"),
    "normal same-day booking unchanged");
  assert.equal(Core.bookingNights(trip.bookings[0]), 1);
  assert.equal(Core.bookingNights(trip.bookings[1]), 0);
  assert.equal(Core.bookingNights({ startDate: "2027-03-10", endDate: "2027-03-12",
    startTime: "15:00", endTime: "11:00" }), 2);
});

/* ---- L1: open-ended trip that already started ---- */
test("round14 L1 started trip with no end date is Active, not Completed/Past", () => {
  const trip = tripWith({ startDate: "2027-03-01", endDate: "" });
  const now = new Date("2027-03-20T12:00:00Z");
  assert.equal(Core.countdown(trip, now).phase, "active");
  assert.match(Core.countdown(trip, now).label, /On trip/);
  assert.equal(Core.tripStatus(trip, now), "Active");
  // Neighbours unchanged: ended trip is Past, future open-ended is Upcoming.
  const ended = tripWith({ startDate: "2027-03-01", endDate: "2027-03-05" });
  assert.equal(Core.tripStatus(ended, now), "Past");
  assert.equal(Core.countdown(ended, now).label, "Completed");
  const future = tripWith({ startDate: "2027-04-01", endDate: "" });
  assert.equal(Core.tripStatus(future, now), "Upcoming");
});

/* ---- L2: end-less timed item inside another item's span ---- */
test("round14 L2 overlap warnings include end-less timed items", () => {
  const trip = tripWith({ itinerary: [
    { title: "Museum", date: "2027-03-11", time: "09:00", endTime: "12:00" },
    { title: "Call home", date: "2027-03-11", time: "10:30" },
    { title: "Lunch", date: "2027-03-11", time: "12:00" },
    { title: "Stroll", date: "2027-03-11", time: "15:00" }
  ] });
  const overlaps = Core.itineraryWarnings(trip).filter((w) => w.kind === "overlap");
  assert.equal(overlaps.length, 1, JSON.stringify(overlaps));
  assert.match(overlaps[0].message, /Museum.*overlaps.*Call home/);
});

/* ---- L3: next-on-route skips items already past today ---- */
test("round14 L3 todayAndNext compares destination wall time", () => {
  const trip = tripWith({ timezone: "Asia/Tokyo", itinerary: [
    { title: "Early train", date: "2027-03-10", time: "08:00", endTime: "09:00" },
    { title: "Point past", date: "2027-03-10", time: "09:30" },
    { title: "Running now", date: "2027-03-10", time: "09:45", endTime: "11:00" },
    { title: "Later today", date: "2027-03-10", time: "14:00" },
    { title: "Tomorrow", date: "2027-03-11", time: "09:00" }
  ] });
  // 01:00Z = 10:00 in Tokyo on Mar 10.
  const tn = Core.todayAndNext(trip, new Date("2027-03-10T01:00:00Z"));
  assert.equal(tn.today, "2027-03-10");
  assert.deepEqual(tn.next.map((i) => i.title), ["Running now", "Later today", "Tomorrow"]);
  assert.equal(tn.nextItem.title, "Running now");
  assert.equal(tn.todayItems.length, 4, "today list still shows the whole day");
});

/* ---- L4: packing template toast at the cap ---- */
test("round14 L4 packing template at cap reports the limit, not already-listed", () => {
  const i = app.indexOf('button("Apply template"');
  const slice = app.slice(i, i + 1200);
  assert.match(slice, /template item\(s\) were not added: the packing list is at the/);
  assert.match(slice, /Core\.LIMITS\.itemsPerList/);
  // Core behaviour the toast relies on: at cap nothing is added.
  const trip = tripWith({});
  trip.packing = Array.from({ length: Core.LIMITS.itemsPerList },
    (_, n) => ({ id: "pk" + n, name: "Item " + n, category: "Gear", qty: 1,
      packed: false, essential: false }));
  assert.equal(Core.applyPackingTemplate(trip, "Beach"), 0);
  assert.equal(trip.packing.length, Core.LIMITS.itemsPerList);
});

/* ---- L5: verified local license grants entitlements ---- */
test("round14 L5 entitlementsFor trusts verified local settings only", () => {
  const verified = Core.entitlementsFor(
    { pro: { licenseStatus: "verified", licenseLast4: "GHJK" } });
  assert.equal(verified.plan, "pro");
  assert.equal(verified.licenseStatus, "verified");
  assert.ok(Object.values(verified.flags).every(Boolean));
  // Pending/format-only still grants nothing, and imports still downgrade.
  assert.equal(Core.entitlementsFor(
    { pro: { licenseStatus: "pending-verification", licenseLast4: "GHJK" } }).plan, "free");
  const imported = Core.parseImport(JSON.stringify({ app: "TravelForge", version: 1,
    trips: [{ title: "T" }],
    settings: { pro: { licenseStatus: "verified", licenseLast4: "GHJK" } } }));
  assert.equal(imported.settings.pro.licenseStatus, "pending-verification");
  assert.equal(imported.settings.pro.plan, "free");
});

/* ---- L6: expense amount rounds to the currency's minor unit ---- */
test("round14 L6 4-decimal currency amounts are not truncated to 3", () => {
  assert.equal(Core.currencyExponent("CLF"), 4);
  const trip = tripWith({ expenses: [
    { description: "clf", amount: 1.2345, currency: "CLF" },
    { description: "kwd", amount: 1.234, currency: "KWD" },
    { description: "jpy", amount: 500.4, currency: "JPY" }
  ] });
  assert.equal(trip.expenses[0].amount, 1.2345);
  assert.equal(trip.expenses[1].amount, 1.234);
  // Sub-minor precision still survives sanitize; totals round (round 11).
  assert.equal(trip.expenses[2].amount, 500.4);
});

/* ---- L7/L8: preserved-copy race and cross-tab scroll restore ---- */
function storageHarness() {
  const start = app.indexOf("function validStateShape");
  const end = app.indexOf("var saveTimer", start);
  assert.ok(start > 0 && end > start);
  const store = new Map();
  const scrolls = [];
  const sandbox = {
    Core, console,
    STORAGE_KEY: "travelforge.v1", UNDO_KEY: "travelforge.v1.undo",
    CORRUPT_KEY: "travelforge.v1.corrupt-backup",
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: { activeElement: null,
      getElementById: (id) => id === "main"
        ? { get scrollTop() { return 640; },
            set scrollTop(y) { scrolls.push([0, y]); } } : null },
    render: () => {}, toast: () => {}
  };
  vm.createContext(sandbox);
  vm.runInContext(
    "var corruptBlocked=false,lastPersistedRaw=null,storageDirty=false,state=null," +
    "stateEpoch=0,pendingNotice='',saveFailed=false,saveFailedAt=0," +
    "unsavedWarning=false,saveConflict=false,modalStack=[];\n" +
    app.slice(start, end) +
    "\n;this.__api={adoptRemote,deletePreservedCopy};",
    sandbox);
  return { api: sandbox.__api, store, scrolls };
}

test("round14 L7 deletePreservedCopy refuses a copy replaced by another tab", () => {
  const h = storageHarness();
  h.store.set("travelforge.v1", JSON.stringify({ trips: [], settings: {} }));
  h.store.set("travelforge.v1.corrupt-backup", "{newer-bad-from-other-tab");
  const r = h.api.deletePreservedCopy("{old-bad-the-user-saw");
  assert.equal(r.ok, false);
  assert.match(r.message, /changed in another tab/);
  assert.equal(h.store.get("travelforge.v1.corrupt-backup"),
    "{newer-bad-from-other-tab", "newer preserved copy must survive");
  // The exact confirmed bytes still delete normally.
  const r2 = h.api.deletePreservedCopy("{newer-bad-from-other-tab");
  assert.equal(r2.ok, true);
  assert.equal(h.store.has("travelforge.v1.corrupt-backup"), false);
});

test("round14 L8 cross-tab adoption always restores scroll position", () => {
  const h = storageHarness();
  const clean = JSON.stringify({ trips: [{ id: "t1", title: "Other tab",
    itinerary: [], bookings: [], documents: [], expenses: [], packing: [],
    places: [], notesList: [] }], settings: {} });
  h.store.set("travelforge.v1", clean);
  assert.equal(h.api.adoptRemote(clean), true);
  assert.deepEqual(h.scrolls, [[0, 640]],
    "scroll restored even with no modal or settings draft");
});

/* ---- L9/L10/L11: documentation honesty ---- */
test("round14 L9 README Android build includes cap add and the patch script", () => {
  const readme = read("README.md");
  assert.match(readme, /npx cap add android/);
  assert.match(readme, /node scripts\/patch-android\.mjs/);
});

test("round14 L10 LESSONS import cap and shell references are current", () => {
  const lessons = read("docs/LESSONS_LEARNED.md");
  assert.doesNotMatch(lessons, /64 MB/);
  assert.match(lessons, /import cap is 8 MB/);
  assert.doesNotMatch(lessons, /native-build\/build-android-shells\.py/);
  assert.match(lessons, /mobile\/scripts\/patch-android\.mjs/);
});

test("round14 L11 no unlimited/PWA marketing against the real caps", () => {
  for (const f of ["README.md", "GUIDE.md", "guide.js", "app.js", "core.js"]) {
    assert.doesNotMatch(read(f), /unlimited trips/i, f);
  }
  assert.doesNotMatch(read("guide.js"), /installable offline web app/);
  assert.match(read("GUIDE.md"), /200 trips and 2,000 items per list/);
  assert.match(read("guide.js"), /200 trips and 2,000 items per list/);
  assert.equal(Core.LIMITS.trips, 200);
  assert.equal(Core.LIMITS.itemsPerList, 2000);
});

/* ---- L12: DST gap/ambiguity convention pinned ---- */
test("round14 L12 spring-forward gap shifts forward, fall-back takes first", () => {
  // America/New_York 2027-03-14: 02:00-03:00 does not exist.
  assert.equal(Core.zonedTimeToUtc("2027-03-14", "02:30", "America/New_York").toISOString(),
    "2027-03-14T07:30:00.000Z", "02:30 gap time becomes 03:30 EDT");
  assert.equal(Core.zonedTimeToUtc("2027-03-14", "01:30", "America/New_York").toISOString(),
    "2027-03-14T06:30:00.000Z");
  assert.equal(Core.zonedTimeToUtc("2027-03-14", "03:30", "America/New_York").toISOString(),
    "2027-03-14T07:30:00.000Z");
  // America/New_York 2027-11-07: 01:30 happens twice; first (EDT) wins.
  assert.equal(Core.zonedTimeToUtc("2027-11-07", "01:30", "America/New_York").toISOString(),
    "2027-11-07T05:30:00.000Z");
});
