/* TravelForge heavy tests by A.R.J. Run: node --test tests/*.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8");

function tripWith(overrides = {}) {
  return Core.sanitizeTrip(Object.assign({
    id: "t1", title: "Test trip", destination: "Lisbon", country: "Portugal",
    startDate: "2027-03-10", endDate: "2027-03-15", timezone: "Europe/Lisbon",
    budget: { amount: 1000, currency: "EUR" }, rates: { USD: 0.9 },
    itinerary: [], bookings: [], documents: [], expenses: [], packing: [], places: [], notesList: []
  }, overrides), Object.create(null));
}

test("date validation rejects impossible calendar dates", () => {
  assert.equal(Core.isValidDate("2027-02-29"), false);
  assert.equal(Core.isValidDate("2028-02-29"), true);
  assert.equal(Core.isValidDate("2027-13-01"), false);
  assert.equal(Core.isValidDate("10/03/2027"), false);
  assert.equal(Core.isValidDate(""), false);
  assert.equal(Core.isValidDate(null), false);
});

test("date arithmetic is DST-proof (date-only UTC math)", () => {
  assert.equal(Core.daysBetween("2027-03-27", "2027-03-29"), 2); // EU DST jump
  assert.equal(Core.daysBetween("2027-11-06", "2027-11-08"), 2); // US DST end
  assert.equal(Core.addDays("2027-12-31", 1), "2028-01-01");
  assert.equal(Core.addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(Core.tripDays(tripWith()), 6);
  assert.equal(Core.tripDays(tripWith({ startDate: "2027-03-10", endDate: "2027-03-10" })), 1);
});

test("timezone validation and today-in-timezone", () => {
  assert.equal(Core.isValidTimeZone("Europe/Lisbon"), true);
  assert.equal(Core.isValidTimeZone("Mars/Olympus"), false);
  assert.equal(Core.isValidTimeZone(""), false);
  assert.equal(Core.isValidTimeZone("<script>"), false);
  const instant = new Date("2027-01-01T02:00:00Z");
  assert.equal(Core.todayInTimeZone("Pacific/Auckland", instant), "2027-01-01");
  assert.equal(Core.todayInTimeZone("America/New_York", instant), "2026-12-31");
  assert.equal(Core.todayInTimeZone("Not/AZone", instant), "2027-01-01");
});

test("countdown phases use the trip timezone calendar", () => {
  const trip = tripWith();
  assert.equal(Core.countdown(trip, new Date("2027-03-01T12:00:00Z")).label, "9 days to go");
  assert.equal(Core.countdown(trip, new Date("2027-03-09T12:00:00Z")).label, "Tomorrow");
  assert.equal(Core.countdown(trip, new Date("2027-03-10T12:00:00Z")).phase, "today");
  assert.equal(Core.countdown(trip, new Date("2027-03-12T12:00:00Z")).phase, "active");
  assert.equal(Core.countdown(trip, new Date("2027-03-15T12:00:00Z")).label, "Last day");
  assert.equal(Core.countdown(trip, new Date("2027-03-20T12:00:00Z")).phase, "past");
  // 23:30 UTC on Mar 9 is already Mar 10 in Tokyo: countdown must say "today".
  const tokyo = tripWith({ timezone: "Asia/Tokyo" });
  assert.equal(Core.countdown(tokyo, new Date("2027-03-09T23:30:00Z")).phase, "today");
});

test("hostile state sanitization drops scripts, proto pollution, and junk", () => {
  const hostile = JSON.parse('{"trips":[{"id":"x","title":"<img src=x onerror=alert(1)>","startDate":"2027-02-30","endDate":"2027-01-01","timezone":"bad zone","budget":{"amount":-5,"currency":"eur!"},"rates":{"USD":"evil","__proto__":{"polluted":true}},"expenses":[{"description":"=cmd","amount":"1e999","currency":"usd"}],"bookings":[{"provider":"P","link":"javascript:alert(1)"},{"provider":"Q","link":"http://insecure.example"}],"places":[{"name":"A","lat":999,"lng":-999}]}],"settings":{"homeCurrency":"zz!"},"__proto__":{"polluted":true}}');
  const state = Core.sanitizeState(hostile);
  assert.equal({}.polluted, undefined);
  const trip = state.trips[0];
  assert.equal(trip.startDate, ""); // impossible date cleared
  assert.equal(trip.timezone, "UTC");
  assert.equal(trip.budgetAmount, 0);
  assert.equal(trip.budgetCurrency, "USD");
  assert.deepEqual(trip.rates, {});
  assert.equal(trip.expenses[0].amount, 0);
  assert.equal(trip.bookings[0].link, "");
  assert.equal(trip.bookings[1].link, ""); // http rejected, https only
  assert.equal(trip.places[0].lat, 90);
  assert.equal(trip.places[0].lng, -180);
  assert.equal(state.settings.homeCurrency, "USD");
});

test("sanitization caps sizes, dedupes ids, swaps reversed dates", () => {
  const raw = { trips: Array.from({ length: 500 }, (_, i) => ({
    id: "same-id", title: "Trip " + i, startDate: "2027-05-10", endDate: "2027-05-01",
    notes: "x".repeat(99999),
    packing: Array.from({ length: 5000 }, () => ({ name: "Item", qty: -3 }))
  })) };
  const state = Core.sanitizeState(raw);
  assert.equal(state.trips.length, Core.LIMITS.trips);
  const ids = new Set(state.trips.map((t) => t.id));
  assert.equal(ids.size, state.trips.length);
  assert.equal(state.trips[0].startDate, "2027-05-01");
  assert.equal(state.trips[0].endDate, "2027-05-10");
  assert.ok(state.trips[0].notes.length <= Core.LIMITS.text);
  assert.equal(state.trips[0].packing.length, Core.LIMITS.itemsPerList);
  assert.equal(state.trips[0].packing[0].qty, 1);
});

test("import parsing rejects invalid and oversized backups", () => {
  assert.throws(() => Core.parseImport("not json"), /not valid JSON/);
  assert.throws(() => Core.parseImport("{}"), /does not contain/);
  assert.throws(() => Core.parseImport('{"trips":[{"noTitle":true}]}'), /No valid trips/);
  assert.throws(() => Core.parseImport("x".repeat(9 * 1024 * 1024)), /8 MB/);
  const ok = Core.parseImport(Core.exportState(Core.sampleState()));
  assert.equal(ok.trips.length, 1);
});

test("expense summary converts only with user rates", () => {
  const trip = tripWith({ expenses: [
    { description: "Hotel", category: "Lodging", amount: 400, currency: "EUR", date: "2027-03-10" },
    { description: "Flight", category: "Transport", amount: 200, currency: "USD", date: "2027-03-10" },
    { description: "Snack", category: "Food", amount: 500, currency: "JPY", date: "2027-03-11" }
  ] });
  const s = Core.expenseSummary(trip);
  assert.equal(s.byCurrency.EUR, 400);
  assert.equal(s.converted, 580); // 400 + 200*0.9; JPY excluded, never invented
  assert.deepEqual(s.unconvertedCurrencies, ["JPY"]);
  assert.equal(s.remaining, 420);
  assert.equal(s.percentUsed, 58);
  assert.equal(s.overBudget, false);
  assert.equal(s.byCategory.Lodging.EUR, 400);
  const over = tripWith({ budget: { amount: 100, currency: "EUR" }, expenses: [
    { description: "X", category: "Other", amount: 150, currency: "EUR" }] });
  assert.equal(Core.expenseSummary(over).overBudget, true);
});

test("packing templates add once and progress is exact", () => {
  const trip = tripWith();
  const added = Core.applyPackingTemplate(trip, "Beach");
  assert.ok(added > 0);
  assert.equal(Core.applyPackingTemplate(trip, "Beach"), 0);
  assert.equal(Core.applyPackingTemplate(trip, "Nope"), 0);
  trip.packing[0].packed = true;
  const p = Core.packingProgress(trip);
  assert.equal(p.packed, 1);
  assert.equal(p.percent, Math.round(100 / trip.packing.length));
  assert.ok(p.essentialMissing >= 1);
});

test("itinerary sorting, day grouping, and overlap conflicts", () => {
  const trip = tripWith({ itinerary: [
    { title: "B", date: "2027-03-11", time: "10:00", endTime: "12:00" },
    { title: "A", date: "2027-03-11", time: "09:00", endTime: "11:00" },
    { title: "C", date: "2027-03-10", time: "" },
    { title: "D", date: "2027-03-11", time: "12:00", endTime: "13:00" }
  ] });
  assert.deepEqual(Core.sortedItinerary(trip).map((i) => i.title), ["C", "A", "B", "D"]);
  assert.equal(Core.itineraryByDay(trip).length, 2);
  const conflicts = Core.itineraryConflicts(trip);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].a, "A");
});

test("booking nights and document expiry warnings", () => {
  assert.equal(Core.bookingNights({ startDate: "2027-03-10", endDate: "2027-03-15" }), 5);
  assert.equal(Core.bookingNights({ startDate: "", endDate: "" }), null);
  const trip = tripWith({ documents: [
    { name: "Old passport", type: "Passport", expiry: "2027-03-12" },
    { name: "Short visa", type: "Visa", expiry: "2027-06-01" },
    { name: "Fine passport", type: "Passport", expiry: "2030-01-01" },
    { name: "Ticket", type: "Ticket", expiry: "2027-04-01" }
  ] });
  const warnings = Core.documentWarnings(trip);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0].message, /before the trip ends/);
  assert.match(warnings[1].message, /6 months/);
});

test("search covers nested items and status filter works", () => {
  const state = Core.sanitizeState({ trips: [
    { id: "a", title: "Alpha", startDate: "2999-01-01", endDate: "2999-01-03",
      bookings: [{ provider: "Hotel", confirmation: "XYZ-9" }], places: [{ name: "Castle" }] },
    { id: "b", title: "Beta", startDate: "2020-01-01", endDate: "2020-01-03", archived: true }
  ] });
  assert.equal(Core.searchTrips(state, "xyz-9", "All").length, 1);
  assert.equal(Core.searchTrips(state, "castle", "All")[0].id, "a");
  assert.equal(Core.searchTrips(state, "", "Upcoming").length, 1);
  assert.equal(Core.searchTrips(state, "", "Archived").length, 1);
  assert.equal(Core.searchTrips(state, "nothing-here", "All").length, 0);
});

test("CSV export neutralizes formula injection and quotes cells", () => {
  const trip = tripWith({ expenses: [
    { description: "=HYPERLINK(\"evil\")", category: "Other", amount: 1, currency: "EUR", date: "2027-03-10", notes: "a,b" }
  ] });
  const csv = Core.expensesCsv(trip);
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes('"a,b"'));
  assert.ok(Core.itineraryCsv(trip).startsWith("Date,Time,End"));
});

test("ICS export converts wall time to UTC, escapes text, handles all-day items", () => {
  const trip = tripWith({ itinerary: [
    { id: "i1", title: "Dinner; with, friends", date: "2027-03-11", time: "19:30", endTime: "21:00", location: "Old town" },
    { id: "i2", title: "Free day", date: "2027-03-12", time: "" }
  ] });
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  // 19:30 in Lisbon on 2027-03-11 is 19:30 UTC (winter time, before DST).
  assert.ok(ics.includes("DTSTART:20270311T193000Z"));
  assert.ok(ics.includes("DTEND:20270311T210000Z"));
  assert.ok(ics.includes("SUMMARY:Dinner\\; with\\, friends"));
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20270312"));
  assert.ok(ics.includes("DTEND;VALUE=DATE:20270313"));
});

test("trip input validation messages", () => {
  assert.ok(Core.validateTripInput({ title: "" }).length >= 1);
  assert.ok(Core.validateTripInput({ title: "X", startDate: "2027-05-10", endDate: "2027-05-01" })
    .some((e) => /on or after/.test(e)));
  assert.ok(Core.validateTripInput({ title: "X", timezone: "Nope/Zone" }).length >= 1);
  assert.deepEqual(Core.validateTripInput({ title: "X", startDate: "2027-05-01", endDate: "2027-05-02", timezone: "UTC", budgetAmount: "10" }), []);
});

test("sample state is valid, future-dated, and complete", () => {
  const state = Core.sampleState(new Date("2027-01-01T00:00:00Z"));
  const trip = state.trips[0];
  assert.equal(trip.startDate, "2027-01-25");
  assert.ok(trip.itinerary.length >= 3 && trip.bookings.length >= 1 && trip.packing.length >= 5);
  assert.equal(Core.sanitizeState(state).trips.length, 1);
});

test("large workload stays correct and fast", () => {
  const expenses = Array.from({ length: 2000 }, (_, i) => ({
    description: "E" + i, category: Core.CATEGORIES[i % 8], amount: 1.5, currency: "EUR", date: "2027-03-10"
  }));
  const trip = tripWith({ expenses });
  const started = Date.now();
  const s = Core.expenseSummary(trip);
  assert.equal(s.converted, 3000);
  assert.ok(Date.now() - started < 2000, "summary must stay fast");
});

test("money formatting and currency guard", () => {
  assert.match(Core.formatMoney(12.5, "EUR"), /12\.50/);
  assert.equal(Core.currency("eur"), "EUR");
  assert.equal(Core.currency("EURO"), "USD");
  assert.equal(Core.safeUrl("https://example.com/x"), "https://example.com/x");
  assert.equal(Core.safeUrl("javascript:alert(1)"), "");
});

test("app files: manifest, icons, CSP, no white in CSS, brand rules", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "TravelForge");
  assert.equal(manifest.display, "standalone");
  const purposes = manifest.icons.map((i) => i.purpose + ":" + i.sizes);
  assert.ok(purposes.includes("any:192x192") && purposes.includes("any:512x512") && purposes.includes("maskable:512x512"));
  for (const icon of manifest.icons) assert.ok(existsSync(root + icon.src), icon.src);
  for (const f of ["icon.svg", "favicon.ico", "apple-touch-icon.png", "GUIDE.md", "README.md", "LICENSE",
                   "desktop/main.js", "mobile/capacitor.config.json", ".github/workflows/android.yml",
                   ".github/workflows/windows.yml", "docs/RESEARCH.md", "docs/LESSONS_LEARNED.md",
                   "docs/icon-framing-proof.png"]) {
    assert.ok(existsSync(root + f), f);
  }
  const svg = read("icon.svg");
  assert.match(svg, /suitcase, compass, route, and location pin/);
  for (const hex of ["#0b0b0f", "#d4af37", "#d90429"]) assert.ok(svg.includes(hex), hex);
  assert.ok(!/#fff\b|#ffffff\b/i.test(svg), "no white in icon.svg");
  const pngSize = (f) => { const b = readFileSync(root + f);
    return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(pngSize("icon-512.png"), [512, 512]);
  assert.deepEqual(pngSize("icon-192.png"), [192, 192]);
  assert.deepEqual(pngSize("icon-maskable-512.png"), [512, 512]);
  assert.deepEqual(pngSize("apple-touch-icon.png"), [180, 180]);
  assert.deepEqual(pngSize("docs/icon-framing-proof.png"), [940, 540]);
  const ico = readFileSync(root + "favicon.ico");
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const icoSizes = [...Array(ico.readUInt16LE(4)).keys()]
    .map((i) => ico[6 + i * 16] || 256).sort((a, b) => a - b);
  assert.deepEqual(icoSizes, [16, 24, 32, 48, 64, 128, 256]);
  const html = read("index.html");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /object-src 'none'/);
  const css = read("style.css").toLowerCase();
  assert.ok(!/#fff\b|#ffffff\b|:\s*white\b|rgb\(\s*255/.test(css.replace(/@media print\{[\s\S]*?\n\}/, "")), "no white color in screen CSS (print paper excepted)");
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /@media print/);
  const license = read("LICENSE");
  assert.match(license, /A\.R\.J Proprietary License/);
  assert.ok(!/MIT License/.test(license));
  const allText = ["index.html", "app.js", "core.js", "guide.js", "README.md", "GUIDE.md"]
    .map(read).join("\n");
  assert.ok(!/\bARJO\b/.test(allText), "FORGE app must not carry the other brand");
  assert.ok(statSync(root + "app.js").size < 200 * 1024, "bundle budget");
});

test("desktop shell is locked down; android config is https-only", () => {
  const main = read("desktop/main.js");
  for (const needle of ["sandbox: true", "contextIsolation: true", "nodeIntegration: false",
                        "requestSingleInstanceLock", "setWindowOpenHandler", "will-navigate"]) {
    assert.ok(main.includes(needle), needle);
  }
  const pkg = JSON.parse(read("desktop/package.json"));
  assert.equal(pkg.author, "A.R.J");
  const targets = pkg.build.win.target.map((t) => t.target);
  assert.deepEqual(targets.sort(), ["nsis", "portable"]);
  const cap = JSON.parse(read("mobile/capacitor.config.json"));
  assert.equal(cap.appId, "com.arj.travelforge");
  assert.equal(cap.server.cleartext, false);
  const mobilePkg = JSON.parse(read("mobile/package.json"));
  assert.equal(mobilePkg.dependencies["@capacitor/core"], mobilePkg.devDependencies["@capacitor/cli"]);
  const androidYml = read(".github/workflows/android.yml");
  assert.match(androidYml, /assembleDebug/);
  assert.match(read(".github/workflows/windows.yml"), /dist:win/);
});

test("credits law: only A.R.J, repository URL present everywhere it belongs", () => {
  const repo = "https://github.com/ARJ-CODEX/travelforge";
  for (const f of ["README.md", "GUIDE.md", "guide.js"]) {
    assert.ok(read(f).includes(repo) || read(f).includes("github.com/ARJ-CODEX/travelforge"), f);
  }
  // No duplicate visible repo text link in the app UI: the three A.R.J
  // icons (GitHub / apps home / coffee donate) carry those links.
  for (const f of ["app.js", "index.html"]) {
    assert.ok(!read(f).includes("github.com/ARJ-CODEX/travelforge"), f + " has no duplicate repo text link");
  }
  assert.ok(read("index.html").includes("https://arj-donate.pages.dev"), "coffee donate icon link");
  for (const f of ["desktop/package.json", "mobile/package.json"]) {
    const pkg = JSON.parse(read(f));
    assert.equal(pkg.author, "A.R.J", f);
    assert.equal(pkg.homepage, repo, f);
    assert.equal(pkg.repository.url, repo + ".git", f);
    assert.ok(!("contributors" in pkg) && !("maintainers" in pkg), f);
  }
  const creditText = ["index.html", "app.js", "core.js", "guide.js", "README.md", "GUIDE.md",
    "LICENSE", "CHANGELOG.md", "desktop/main.js", "mobile/scripts/stage-web.mjs"]
    .map(read).join("\n");
  const copyrights = [...creditText.matchAll(/Copyright \(c\) ([A-Za-z.]+)/g)].map((m) => m[1].replace(/\.$/, ""));
  assert.ok(copyrights.length > 0 && copyrights.every((name) => name === "A.R.J"),
    "only A.R.J in copyright lines: " + copyrights.join(", "));
  assert.ok(!/\bmaintainers?\b/i.test(creditText) &&
    !/\b(created|developed|made) by (?!A\.R\.J\b)[A-Z]/.test(creditText),
    "no other credit roles");
  assert.doesNotMatch(creditText, /\bby A\.R\.J\b/i, "no By A.R.J text");
  assert.match(creditText, /\u00a9 A\.R\.J/);
  assert.match(read("LICENSE"), /Copyright \(c\) A\.R\.J/);
});

test("usability law: first-run, empty states, and simplified forms are wired", () => {
  const app = read("app.js");
  for (const needle of ["Welcome to TravelForge", "Create your first trip", "Explore the sample trip",
                        "Hide this welcome", "Start planning this trip", "Clear search and filters",
                        "Only the title is required", "More options: timezone, budget, travelers, notes (optional)",
                        "Export calendar (.ics)", "Archive trip", "Restore trip",
                        'view.name === "dashboard" && historyDepth === 0']) {
    assert.ok(app.includes(needle), needle);
  }
  const html = read("index.html");
  assert.match(html, /Close menu/);
  assert.match(html, /&#9776; Menu/);
  const guide = read("guide.js");
  assert.match(guide, /Getting started/);
  assert.match(guide, /About TravelForge/);
});

test("re-sanitizing a stored trip preserves its budget", () => {
  const state = Core.sampleState();
  const trip = state.trips[0];
  assert.equal(trip.budgetAmount, 900);
  const again = Core.sanitizeTrip(JSON.parse(JSON.stringify(trip)), Object.create(null));
  assert.equal(again.budgetAmount, 900);
  assert.equal(again.budgetCurrency, "EUR");
});

test("pro entitlements: free is complete, key format validated, no fake activation", () => {
  const ent = Core.entitlementsFor(Core.emptyState().settings);
  assert.equal(ent.plan, "free");
  for (const f of Core.FREE_FEATURES) assert.equal(ent.flags[f.id], true, f.id);
  for (const f of Core.PRO_FEATURES) assert.equal(ent.flags[f.id], false, f.id);
  // Build a format-valid key with the documented checksum algorithm.
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const body = "ABCDE23456FGHJK";
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum = (sum + alphabet.indexOf(body[i]) * (i + 3)) % alphabet.length;
  const key = "TF1-" + body.slice(0, 5) + "-" + body.slice(5, 10) + "-" + body.slice(10) + "-" + alphabet[sum];
  const ok = Core.validateLicenseKey("  " + key.toLowerCase() + " ");
  assert.equal(ok.valid, true);
  assert.equal(ok.last4, "GHJK");
  assert.equal(Core.validateLicenseKey(key.slice(0, -1) + (key.endsWith("A") ? "B" : "A")).valid, false);
  assert.equal(Core.validateLicenseKey("TF1-ABCDE-23456-FGHJK").valid, false);
  assert.equal(Core.validateLicenseKey("not a key").valid, false);
  assert.equal(Core.validateLicenseKey("").valid, false);
  assert.equal(Core.validateLicenseKey(null).valid, false);
  // Format-valid / pending never grants Pro; hostile stored flags are ignored.
  assert.equal(Core.entitlementsFor({ pro: { plan: "pro", licenseStatus: "pending-verification", licenseLast4: "GHJK" } }).plan, "free");
  assert.equal(Core.sanitizePro({ plan: "pro", licenseStatus: "none", licenseLast4: "GHJK" }).plan, "free");
  assert.equal(Core.sanitizePro({ licenseStatus: "pending-verification", licenseLast4: "bad!" }).licenseStatus, "none");
  // Imported backups cannot grant Pro; trusted local state can hold verified.
  const backup = JSON.stringify({ trips: [], settings: { pro: { licenseStatus: "verified", licenseLast4: "GHJK" } } });
  assert.equal(Core.parseImport(backup).settings.pro.plan, "free");
  assert.equal(Core.parseImport(backup).settings.pro.licenseStatus, "pending-verification");
  assert.equal(Core.sanitizeState(JSON.parse(backup), true).settings.pro.plan, "pro");
  // No invented payment details anywhere in the app or docs.
  const text = ["app.js", "core.js", "guide.js", "README.md", "GUIDE.md"].map(read).join("\n");
  assert.ok(!/\b(0x[a-fA-F0-9]{40}|bc1[a-z0-9]{20,}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})\b/.test(text),
    "no wallet addresses");
  assert.match(text, /official donate page/);
  assert.ok(!/No wallet address is published|sponsor link.*not configured/i.test(text),
    "no sponsor contradiction");
  assert.match(text, /Pro & support/);
});

test("service worker caches the shell and cleans old caches", () => {
  const sw = read("sw.js");
  assert.match(sw, /travelforge-v11/);
  assert.match(sw, /allSettled/, "missing binary icons must not fail offline install");
  assert.match(sw, /OPTIONAL/);
  assert.ok(existsSync(root + ".github/workflows/ci.yml"), "CI workflow present");
  assert.match(sw, /caches\.delete/);
  assert.match(sw, /skipWaiting/);
});

test("DST conversion, overnight items, tight-transfer and outside warnings", () => {
  assert.equal(Core.zonedTimeToUtc("2027-01-15", "10:00", "Europe/Lisbon").toISOString(), "2027-01-15T10:00:00.000Z");
  assert.equal(Core.zonedTimeToUtc("2027-07-15", "10:00", "Europe/Lisbon").toISOString(), "2027-07-15T09:00:00.000Z");
  assert.equal(Core.zonedTimeToUtc("2027-07-15", "10:00", "America/New_York").toISOString(), "2027-07-15T14:00:00.000Z");
  assert.equal(Core.zonedTimeToUtc("2027-01-15", "10:00", "America/New_York").toISOString(), "2027-01-15T15:00:00.000Z");
  const trip = tripWith({ itinerary: [
    { title: "Red-eye", date: "2027-03-10", time: "23:00", endTime: "01:30" },
    { title: "Early tour", date: "2027-03-11", time: "02:00", endTime: "03:00" },
    { title: "Far away", date: "2027-04-01", time: "10:00", endTime: "11:00" }
  ], bookings: [{ type: "Hotel", provider: "H", startDate: "2027-03-10", startTime: "15:00",
    endDate: "2027-03-12", endTime: "11:00" }] });
  const kinds = Core.itineraryWarnings(trip).map((w) => w.kind);
  assert.ok(kinds.includes("tight") && kinds.includes("outside"));
  assert.equal(Core.itemSpan(trip.itinerary[0]).overnight, true);
  const ics = Core.itineraryIcs(trip, new Date("2027-01-01T00:00:00Z"));
  assert.ok(ics.includes("SUMMARY:Red-eye") && ics.includes("DTEND:20270311T013000Z"), "overnight end next day");
  assert.ok(ics.includes("SUMMARY:Hotel: H"), "bookings exported to calendar");
  assert.ok(ics.split("\r\n").every((l) => l.length <= 75), "RFC 5545 line folding");
});

test("expense split: exact cents, settlements, foreign currency kept separate", () => {
  const trip = tripWith({ travelers: ["A", "B", "C"], expenses: [
    { description: "Dinner", amount: 100, currency: "EUR", paidBy: "A" },
    { description: "Taxi", amount: 10, currency: "JPY", paidBy: "B" },
    { description: "Solo", amount: 30, currency: "EUR", paidBy: "C", splitAmong: ["C"] }
  ] });
  const split = Core.expenseSplit(trip);
  const sum = split.balances.reduce((a, b) => a + Math.round(b.balance * 100), 0);
  assert.equal(sum, 0, "balances sum to zero exactly");
  assert.deepEqual(split.settlements, [
    { from: "B", to: "A", amount: 33.33 }, { from: "C", to: "A", amount: 33.33 }]);
  assert.equal(split.foreign[0].currency, "JPY");
  assert.ok(split.foreign[0].settlements.every((m) => Number.isInteger(m.amount)), "JPY whole yen");
  const report = Core.expenseReportText(trip);
  assert.match(report, /B pays A/);
  assert.match(report, /Not converted/);
  assert.equal(Core.maskSecret("ABC123XYZ"), "\u2022\u2022\u2022\u2022XYZ".slice(0, 4) + "3XYZ");
  assert.equal(Core.maskSecret("ab"), "\u2022\u2022\u2022\u2022");
});

test("today/next uses destination date; search covers notes body", () => {
  const trip = tripWith({ timezone: "Asia/Tokyo", itinerary: [
    { title: "Past", date: "2027-03-09", time: "10:00" },
    { title: "Today item", date: "2027-03-10", time: "09:00" },
    { title: "Future", date: "2027-03-12", time: "09:00" }
  ], notesList: [{ title: "N", body: "hidden waterfall trailhead" }] });
  const tn = Core.todayAndNext(trip, new Date("2027-03-09T16:00:00Z")); // Mar 10 in Tokyo
  assert.equal(tn.today, "2027-03-10");
  assert.equal(tn.todayItems[0].title, "Today item");
  assert.equal(tn.nextItem.title, "Today item");
  const state = Core.sanitizeState({ trips: [JSON.parse(JSON.stringify(trip))] });
  assert.equal(Core.searchTrips(state, "waterfall", "All").length, 1);
  const preview = Core.importPreview(state);
  assert.equal(preview[0].counts.itinerary, 3);
});

test("stress: maximum-size state sanitizes, searches, splits within budget", () => {
  const big = { trips: Array.from({ length: 220 }, (_, t) => ({
    id: "trip-" + t, title: "Trip " + t + " " + "x".repeat(50),
    startDate: "2027-03-10", endDate: "2027-03-15", timezone: "Europe/Lisbon",
    budget: { amount: 5000, currency: "EUR" }, rates: { USD: 0.9 },
    travelers: ["A", "B", "C", "D"],
    itinerary: Array.from({ length: 120 }, (_, i) => ({ title: "Item " + i, date: "2027-03-11",
      time: String(i % 24).padStart(2, "0") + ":00", endTime: String(i % 24).padStart(2, "0") + ":30" })),
    expenses: Array.from({ length: 800 }, (_, i) => ({ description: "E" + i, amount: 3.33,
      currency: i % 3 ? "EUR" : "USD", paidBy: ["A", "B", "C", "D"][i % 4], date: "2027-03-11" })),
    packing: Array.from({ length: 200 }, (_, i) => ({ name: "P" + i, packed: i % 2 === 0 }))
  })) };
  const started = Date.now();
  const state = Core.sanitizeState(big);
  assert.equal(state.trips.length, Core.LIMITS.trips);
  const found = Core.searchTrips(state, "trip 199", "All");
  assert.ok(found.length >= 1);
  const split = Core.expenseSplit(state.trips[0]);
  assert.equal(split.balances.reduce((a, b) => a + Math.round(b.balance * 100), 0), 0);
  const warnings = Core.itineraryWarnings(state.trips[0]);
  assert.ok(warnings.length > 0);
  const json = Core.exportState(state);
  assert.ok(json.length > 8 * 1024 * 1024, "maximum-size export exceeds import cap");
  assert.throws(() => Core.parseImport(json), /8 MB/, "oversized backup refused before parse");
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 120000, "stress workload took " + elapsed + "ms");
});

test("hostile import volume: deep junk, duplicates, oversized strings", () => {
  const junk = { trips: Array.from({ length: 1000 }, (_, i) => ({
    id: "dup", title: i % 2 ? "Ok " + i : "",
    itinerary: "nope", expenses: [null, 42, { description: "x".repeat(100000), amount: 1e308 }],
    notesList: [{ title: "N", body: "y".repeat(500000) }]
  })) };
  const state = Core.sanitizeState(junk);
  assert.ok(state.trips.length <= Core.LIMITS.trips);
  assert.ok(state.trips.every((t) => t.notesList.every((n) => n.body.length <= 20000)));
  assert.throws(() => Core.parseImport("{".repeat(100000)), /not valid JSON/);
});

test("CSV export keeps plain negative numbers numeric, escapes real formulas", () => {
  const trip = tripWith({ expenses: [
    { description: "-5", amount: 5, currency: "EUR", paidBy: "-2+2", notes: " =2+2" },
    { description: "-5 lunch", amount: 5, currency: "EUR", paidBy: "Alex", notes: "" }
  ] });
  const csv = Core.expensesCsv(trip);
  assert.match(csv, /,-5,5\.00,EUR,'-2\+2,,'=2\+2/);
  assert.match(csv, /,'-5 lunch,/);
});

test("storage safety wiring: multi-tab, corrupt shape, dirty-only flush, undo abort", () => {
  const app = read("app.js");
  assert.match(app, /addEventListener\("storage"/, "cross-tab updates are adopted");
  assert.match(app, /changed in another tab/, "stale tab cannot clobber newer data");
  assert.match(app, /validStateShape/, "valid JSON with wrong shape is treated as corrupt");
  assert.match(app, /corruptBlocked/, "unpreservable corrupt data is never overwritten");
  assert.match(app, /if \(storageDirty\) save\(\);/, "hide/pagehide flush only writes real changes");
  assert.match(app, /Delete without undo/, "storage-full delete offers explicit no-undo instead of deadlock");
  assert.match(app, /Import was NOT saved/, "failed import rolls back to previous data");
  assert.match(app, /LIMITS\.trips/, "trip cap enforced before silent truncation");
  assert.match(app, /LIMITS\.itemsPerList/, "item cap enforced before silent truncation");
});

test("numeric overflow inputs are rejected, not silently clamped", () => {
  assert.ok(Core.validateTripInput({ title: "T", budgetAmount: "2000000000" })
    .some((e) => /Budget must be between/.test(e)));
  assert.deepEqual(Core.validateTripInput({ title: "T", budgetAmount: "100" }), []);
});

test("narrow-screen grids cannot force horizontal overflow", () => {
  const css = read("style.css");
  assert.match(css, /minmax\(min\(280px,100%\),1fr\)/);
  assert.match(css, /minmax\(min\(170px,100%\),1fr\)/);
});

test("hostile names/ids cannot pollute prototypes, vanish split money, or unmask codes", () => {
  const trip = tripWith({
    travelers: ["__proto__", "constructor", "Ann"],
    expenses: [
      { id: "e1", description: "x", amount: 90, currency: "EUR", paidBy: "__proto__" },
      { id: "e2", description: "y", amount: 30, currency: "EUR", paidBy: "constructor" }
    ]
  });
  const summary = Core.expenseSummary(trip);
  assert.equal(summary.byPayer["__proto__"].EUR, 90);
  assert.equal(summary.byPayer["constructor"].EUR, 30);
  assert.equal(Object.prototype.EUR, undefined, "no prototype pollution");
  assert.equal({}.EUR, undefined);
  const split = Core.expenseSplit(trip);
  const byName = Object.fromEntries(split.balances.map((b) => [b.name, b.balance]));
  assert.deepEqual(byName, Object.fromEntries([["__proto__", 50], ["constructor", -10], ["Ann", -40]]));
  assert.equal(split.settlements.reduce((a, m) => a + m.amount, 0), 50);
  // Imported booking/document ids that collide with Object.prototype members
  // must start masked: the reveal map is null-prototype in app.js.
  const app = read("app.js");
  assert.match(app, /var revealedSecrets = Object\.create\(null\);/);
  assert.ok(Core.validateTripInput(null).length > 0, "null input fails closed, no crash");
});
