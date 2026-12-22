/* TravelForge Qwen round-15 regression tests by A.R.J. */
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

/* ---- 1: in-progress overnight item after midnight ---- */
test("round15-1 overnight item stays in Today/Next until it ends", () => {
  const trip = tripWith({ itinerary: [
    { title: "Evening show", date: "2027-03-10", time: "20:00", endTime: "22:00" },
    { title: "Red-eye", date: "2027-03-10", time: "23:00", endTime: "01:00" },
    { title: "Breakfast", date: "2027-03-11", time: "08:00" }
  ] });
  const afterMidnight = Core.todayAndNext(trip, new Date("2027-03-11T00:30:00Z"));
  assert.equal(afterMidnight.today, "2027-03-11");
  assert.deepEqual(afterMidnight.todayItems.map((i) => i.title),
    ["Red-eye", "Breakfast"], "still-running overnight item is today's");
  assert.deepEqual(afterMidnight.next.map((i) => i.title),
    ["Red-eye", "Breakfast"]);
  assert.equal(afterMidnight.nextItem.title, "Red-eye");
  // At/after its end it is gone; yesterday's finished item never returns.
  const afterEnd = Core.todayAndNext(trip, new Date("2027-03-11T01:00:00Z"));
  assert.deepEqual(afterEnd.todayItems.map((i) => i.title), ["Breakfast"]);
  assert.deepEqual(afterEnd.next.map((i) => i.title), ["Breakfast"]);
  // A done overnight item is in today's list but not Next.
  const doneTrip = tripWith({ itinerary: [
    { title: "Red-eye", date: "2027-03-10", time: "23:00", endTime: "01:00", done: true },
    { title: "Breakfast", date: "2027-03-11", time: "08:00" }
  ] });
  const doneTn = Core.todayAndNext(doneTrip, new Date("2027-03-11T00:30:00Z"));
  assert.deepEqual(doneTn.todayItems.map((i) => i.title), ["Red-eye", "Breakfast"]);
  assert.deepEqual(doneTn.next.map((i) => i.title), ["Breakfast"]);
});

/* ---- 2: tight transfer to an end-less successor ---- */
test("round15-2 tight-transfer warning for end-less successor", () => {
  const trip = tripWith({ itinerary: [
    { title: "Flight", date: "2027-03-11", time: "09:00", endTime: "10:00" },
    { title: "Call home", date: "2027-03-11", time: "09:30" },
    { title: "Train", date: "2027-03-11", time: "10:20" },
    { title: "Bus", date: "2027-03-11", time: "11:30" }
  ] });
  const warnings = Core.itineraryWarnings(trip);
  const tight = warnings.filter((w) => w.kind === "tight");
  assert.equal(tight.length, 1, JSON.stringify(warnings));
  assert.equal(tight[0].a, "Flight");
  assert.equal(tight[0].b, "Train");
  assert.equal(tight[0].gapMinutes, 20);
  // Neighbours: end-less item inside the flight is overlap, not tight;
  // the wide-gap end-less Bus warns about nothing (Train has no known end).
  assert.equal(warnings.filter((w) => w.kind === "overlap").length, 1);
  const wide = tripWith({ itinerary: [
    { title: "Flight", date: "2027-03-11", time: "09:00", endTime: "10:00" },
    { title: "Train", date: "2027-03-11", time: "11:00" }
  ] });
  assert.equal(Core.itineraryWarnings(wide)
    .filter((w) => w.kind === "tight").length, 0);
});

/* ---- 3: import clamping is reported ---- */
test("round15-3 importLimitReport counts clamped numbers", () => {
  const raw = { app: "TravelForge", version: 1, trips: [
    { id: "t1", title: "Clamped", timezone: "UTC",
      budget: { amount: 2000000000, currency: "EUR" },
      rates: { USD: 2000000, GBP: 0.8 },
      itinerary: [],
      bookings: [{ provider: "Hotel", cost: -5, currency: "EUR" }],
      documents: [{ name: "Passport", fileSize: 2000000000000 }],
      expenses: [
        { description: "Dinner", amount: 2000000000, currency: "EUR" },
        { amount: 2000000000, currency: "EUR" } /* invalid: not kept, not counted */
      ],
      packing: [{ name: "Socks", qty: 10000 }],
      places: [{ name: "Pole", lat: 100, lng: -200 }],
      notesList: [{ title: "Note", updatedAt: -1 }]
    },
    { id: "t2", budget: { amount: 2000000000 } } /* no title: dropped, not counted */
  ], settings: {} };
  const imported = Core.parseImport(JSON.stringify(raw));
  const report = Core.importLimitReport(raw, imported);
  /* budget, rate, booking cost, file size, expense amount, qty, lat, lng,
     note updatedAt = 9 clamped numbers. */
  assert.equal(report.clampedNumbers, 9, JSON.stringify(report));
  const trip = imported.trips[0];
  assert.equal(trip.budgetAmount, Core.LIMITS.amount);
  assert.equal(trip.expenses[0].amount, Core.LIMITS.amount);
  assert.equal(trip.packing[0].qty, Core.LIMITS.qty);
  assert.equal(trip.places[0].lat, 90);
  assert.equal(trip.places[0].lng, -180);
  // In-range import reports zero, and the preview surfaces the count.
  const clean = { trips: [{ title: "Clean", budget: { amount: 10, currency: "EUR" },
    expenses: [{ description: "Tea", amount: 3, currency: "EUR" }],
    packing: [{ name: "Hat", qty: 1 }], places: [{ name: "Park", lat: 1, lng: 2 }] }],
    settings: {} };
  assert.equal(Core.importLimitReport(clean,
    Core.parseImport(JSON.stringify(clean))).clampedNumbers, 0);
  assert.match(app, /limitReport\.clampedNumbers/);
  assert.match(app, /adjusted to the nearest allowed value/);
});

/* ---- 4: reversed booking dates on import ---- */
test("round15-4 reversed booking dates swap like trip dates", () => {
  const trip = tripWith({ bookings: [
    { provider: "Hotel", type: "Hotel", startDate: "2027-03-12", startTime: "15:00",
      endDate: "2027-03-10", endTime: "11:00" },
    { provider: "Redeye", type: "Flight", startDate: "2027-03-10", startTime: "23:00",
      endDate: "2027-03-10", endTime: "01:00" }
  ] });
  const hotel = trip.bookings[0];
  assert.equal(hotel.startDate, "2027-03-10");
  assert.equal(hotel.endDate, "2027-03-12");
  assert.equal(hotel.startTime, "15:00", "check-in time keeps its role");
  assert.equal(hotel.endTime, "11:00", "check-out time keeps its role");
  assert.equal(Core.bookingNights(hotel), 2);
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  assert.ok(ics.includes("DTSTART:20270310T150000Z\r\nDTEND:20270312T110000Z"),
    "exports the real span, not a one-hour event:\n" + ics);
  // Neighbour: same-day overnight booking still rolls to the next day.
  assert.ok(ics.includes("DTSTART:20270310T230000Z\r\nDTEND:20270311T010000Z"));
  assert.equal(Core.bookingNights(trip.bookings[1]), 1);
});

/* ---- 5: dashboard Next countdown stat refreshes ---- */
test("round15-5 dashboard Next stat carries data-countdown-trip", () => {
  const dash = app.slice(app.indexOf("function renderDashboard("),
    app.indexOf("function renderTrips("));
  assert.match(dash, /"Next: " \+ next\.title/);
  assert.match(dash, /next \? next\.id : null/);
  assert.match(dash, /"data-countdown-trip": pair\[2\] \|\| null/);
  // The 60-second timer refreshes exactly that attribute.
  assert.match(app, /querySelectorAll\("\[data-countdown-trip\]"\)/);
  assert.match(app, /\}, 60000\);/);
  // Same stat on the trip overview is wired the same way.
  const overview = app.slice(app.indexOf("function renderOverview("),
    app.indexOf("function renderItinerary("));
  assert.match(overview, /"Countdown \(" \+ trip\.timezone \+ "\)", trip\.id/);
});

/* ---- 6: regular modals trap Tab focus ---- */
test("round15-6 modal Tab trap wraps, Escape/close/restore unchanged", () => {
  const start = app.indexOf("function trapModalTab(");
  const end = app.indexOf("function hookNativeBack(", start);
  assert.ok(start > 0 && end > start);
  function el(name, visible = true) {
    return { name, disabled: false,
      getClientRects: () => visible ? [1] : [],
      focus() { sandbox.document.activeElement = this; } };
  }
  const first = el("first"), middle = el("middle"), last = el("last");
  const hidden = el("hidden", false);
  const topBackdrop = { querySelectorAll: () => [first, middle, hidden, last] };
  const bottomBackdrop = { querySelectorAll: () => [el("bottom")] };
  const sandbox = {
    modalStack: [{ backdrop: bottomBackdrop }, { backdrop: topBackdrop }],
    document: { activeElement: null }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + "\n;this.__trap=trapModalTab;", sandbox);
  function tab(shiftKey = false) {
    const event = { key: "Tab", shiftKey, prevented: false,
      preventDefault() { this.prevented = true; } };
    return { handled: sandbox.__trap(event), event };
  }
  sandbox.document.activeElement = last;
  let r = tab();
  assert.equal(r.handled, true); assert.equal(r.event.prevented, true);
  assert.equal(sandbox.document.activeElement, first, "Tab wraps last -> first (top modal)");
  sandbox.document.activeElement = first;
  r = tab(true);
  assert.equal(r.handled, true); assert.equal(r.event.prevented, true);
  assert.equal(sandbox.document.activeElement, last, "Shift+Tab wraps first -> last");
  sandbox.document.activeElement = middle;
  r = tab();
  assert.equal(r.handled, false); assert.equal(r.event.prevented, false);
  assert.equal(sandbox.document.activeElement, middle, "natural order in between");
  sandbox.document.activeElement = { name: "page behind" };
  r = tab();
  assert.equal(sandbox.document.activeElement, first, "focus outside is pulled in");
  sandbox.document.activeElement = { name: "page behind" };
  r = tab(true);
  assert.equal(sandbox.document.activeElement, last);
  sandbox.modalStack = [];
  sandbox.document.activeElement = middle;
  r = tab();
  assert.equal(r.handled, false); assert.equal(r.event.prevented, false);
  assert.equal(sandbox.document.activeElement, middle, "no modal: no trap");
  // Neighbours: Escape still closes the modal, close still restores focus,
  // and the exit dialog's Tab does not bubble into the modal trap.
  assert.match(app, /event\.key === "Escape"\) \{\s*if \(modalStack\.length\) requestCloseModal\(\);/);
  assert.match(app, /entry\.previouslyFocused\.focus\(\)/);
  assert.match(app, /e\.key === "Tab"\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
});

/* ---- 7: no extra Back press after closing a modal via Back ---- */
test("round15-7 Back after modal-Back reaches previous view in one press", () => {
  const start = app.indexOf("function settingsDirty()");
  const end = app.indexOf('document.addEventListener("keydown"', start);
  assert.ok(start > 0 && end > start);
  function harness(entries, view, modalOpen) {
    const calls = [];
    let popstateHandler = null;
    const history = {
      entries: entries.slice(), index: entries.length - 1,
      pushState(state) {
        this.entries = this.entries.slice(0, this.index + 1);
        this.entries.push(state); this.index++;
      },
      back() {
        if (this.index <= 0) { calls.push("leave-app"); return; }
        this.index--;
        popstateHandler({ state: this.entries[this.index] });
      }
    };
    const sandbox = {
      modalStack: modalOpen ? [{ dirty: false }] : [],
      historyDepth: entries.length - 1,
      backDuplicateSkip: 0,
      view,
      state: { settings: { homeCurrency: "EUR", reduceMotion: false } },
      $: () => ({ hidden: true }),
      closeDrawer: () => calls.push("closeDrawer"),
      requestCloseModal: () => { calls.push("closeModal"); sandbox.modalStack = []; },
      navigate: () => calls.push("navigate"),
      render: () => calls.push("render:" + sandbox.view.name),
      history,
      document: { getElementById: () => null },
      window: { __arjShowDiscard: (cb) => calls.push("discard"),
        addEventListener: (name, fn) => { if (name === "popstate") popstateHandler = fn; } }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end), sandbox);
    return { sandbox, calls, history };
  }
  const dash = { tf: true, view: { name: "dashboard", tripId: null, tab: "Overview" } };
  const tripView = { name: "trip", tripId: "t1", tab: "Overview" };
  // Normal: dashboard -> trip, modal open. Back closes modal, next Back
  // lands on the dashboard in one press (no same-view re-render).
  let h = harness([dash, { tf: true, view: tripView }], tripView, true);
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal"]);
  assert.equal(h.sandbox.view.name, "trip");
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal", "render:dashboard"]);
  // Same view twice in history (e.g. nav tapped again), modal open: Back
  // closes the modal, next Back must skip the same-view entry beneath the
  // duplicate instead of appearing to do nothing.
  const tripsView = { name: "trips", tripId: null, tab: "Overview" };
  h = harness([dash, { tf: true, view: tripsView }, { tf: true, view: tripsView }],
    tripsView, true);
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal"]);
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal", "render:dashboard"],
    "one press past the same-view duplicate, no extra press");
  // Root guard: same-view entry at the root is not skipped out of the app.
  h = harness([{ tf: true, view: tripsView }, { tf: true, view: tripsView }],
    tripsView, true);
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal"]);
  h.history.back();
  assert.deepEqual(h.calls, ["closeModal", "render:trips"],
    "root entry renders instead of auto-leaving");
  // Neighbour: plain Back with no modal still navigates normally, and
  // navigating afresh disarms the skip.
  h = harness([dash, { tf: true, view: tripView }], tripView, false);
  h.history.back();
  assert.deepEqual(h.calls, ["render:dashboard"]);
  assert.match(app, /function navigate\(next, replace\) \{\s*backDuplicateSkip = 0;/);
});
