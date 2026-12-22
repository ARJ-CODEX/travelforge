/* TravelForge Qwen round-9 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const app = readFileSync(root + "app.js", "utf8");

test("save failure leaves persistent banner with retry and export", () => {
  assert.match(app, /var unsavedWarning = false/);
  assert.match(app, /unsavedWarning = true/);
  assert.match(app, /function unsavedBanner\(\)/);
  assert.match(app, /role: "alert"/);
  assert.match(app, /Retry saving/);
  assert.match(app, /Export backup/);
  assert.match(app, /var banner = unsavedBanner\(\); if \(banner\) main\.appendChild\(banner\)/);
  assert.match(app, /unsavedWarning = false/);
});

test("inFlight counter guards exit during download and file read", async () => {
  assert.match(app, /var inFlight = 0/);
  assert.match(app, /function trackOperation\(promise\)/);
  assert.match(app, /return trackOperation\(downloadNow\(filename, text, type\)\)/);
  assert.match(app, /trackOperation\(file\.text\(\)\)/);
  assert.match(app, /if \(inFlight > 0\) return "An operation is still running/);
  // Behavioral replay of the counter semantics extracted from source shape:
  let inFlight = 0;
  const track = (p) => { inFlight++; return Promise.resolve(p).then(
    (v) => { inFlight--; return v; }, (e) => { inFlight--; throw e; }); };
  let release; const pending = track(new Promise((r) => { release = r; }));
  assert.equal(inFlight, 1);
  release("done"); assert.equal(await pending, "done"); assert.equal(inFlight, 0);
  await assert.rejects(track(Promise.reject(new Error("x"))));
  assert.equal(inFlight, 0, "rejection also decrements");
});

test("import cap is 8 MB and newer/other-app backups are refused", () => {
  assert.throws(() => Core.parseImport("x".repeat(9 * 1024 * 1024)), /8 MB/);
  assert.throws(() => Core.parseImport(JSON.stringify(
    { app: "TravelForge", version: Core.VERSION + 1, trips: [{ title: "T" }] })),
    /newer TravelForge version/);
  assert.throws(() => Core.parseImport(JSON.stringify(
    { app: "OtherForge", version: 1, trips: [{ title: "T" }] })), /not TravelForge/);
  const ok = Core.parseImport(Core.exportState(Core.sampleState()));
  assert.ok(ok.trips.length >= 1, "own export still imports");
});

test("unknown import fields are counted for the preview", () => {
  const raw = { app: "TravelForge", version: 1, futureTop: 1,
    settings: { homeCurrency: "USD", futureSetting: true },
    trips: [{ title: "T", futureTrip: {}, itinerary: [
      { title: "A", futureItem: 1 }, { title: "B" }] }] };
  const imported = Core.parseImport(JSON.stringify(raw));
  const report = Core.importLimitReport(raw, imported);
  assert.equal(report.unknownFields, 4);
  assert.match(app, /limitReport\.unknownFields/);
  assert.match(app, /unknown field\(s\)/);
});
