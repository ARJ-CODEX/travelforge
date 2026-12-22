/* TravelForge MiniMax round-8 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8");

test("B1: test root paths use fileURLToPath, never URL.pathname", () => {
  for (const f of ["tests/travelforge.test.mjs", "tests/qwen-regressions.test.mjs",
                   "tests/browser-check.mjs"]) {
    const src = read(f);
    assert.match(src, /fileURLToPath\(new URL\("\.\.", import\.meta\.url\)\)/, f);
    assert.doesNotMatch(src, /new URL\("\.\.", import\.meta\.url\)\.pathname/, f);
  }
  assert.ok(existsSync(join(root, "core.js")), "resolved root is the real app root");
});

test("B2: desktop quit still passes through the Stay/Exit close guard", async () => {
  const src = read("desktop/main.js");
  assert.doesNotMatch(src, /removeAllListeners/);
  const appHandlers = {};
  let win = null;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.prompts = 0;
      this.webContents.executeJavaScript = () => { this.prompts++; return Promise.resolve(false); };
      win = this;
    }
    loadURL() {}
    isDestroyed() { return false; }
    close() { this.emit("close", { preventDefault() {} }); }
  }
  const app = {
    requestSingleInstanceLock: () => true,
    on: (name, fn) => { appHandlers[name] = fn; },
    whenReady: () => ({ then: (cb) => cb() }),
    quit: () => {}
  };
  const sandbox = {
    console, __dirname: join(root, "desktop"),
    require: (id) => id === "electron"
      ? { app, BrowserWindow: FakeWindow, shell: { openExternal() {} } }
      : require(id)
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  assert.ok(win, "window created");
  /* Simulate app.quit(): before-quit fires first, then the window closes.
     The close must still be intercepted and Stay/Exit asked. */
  if (appHandlers["before-quit"]) appHandlers["before-quit"]();
  let prevented = 0;
  win.emit("close", { preventDefault: () => prevented++ });
  assert.equal(prevented, 1, "close after before-quit is still guarded");
  await new Promise((r) => setImmediate(r));
  assert.equal(win.prompts, 1, "Stay/Exit prompt was asked");
  /* User chose Stay (prompt resolved false): a second quit attempt must
     ask again, not slip through a removed listener. */
  win.emit("close", { preventDefault: () => prevented++ });
  assert.equal(prevented, 2, "second close is guarded too");
});

function fakeAndroidProject(gradle) {
  const dir = mkdtempSync(join(tmpdir(), "tf-patch-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "android/app/src/main"), { recursive: true });
  mkdirSync(join(dir, "android/app/src/debug"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.1.1" }));
  writeFileSync(join(dir, "scripts/patch-android.mjs"), read("mobile/scripts/patch-android.mjs"));
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET"></uses-permission>
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <application android:label="TravelForge" android:usesCleartextTraffic="true"></application>
</manifest>`;
  writeFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), manifest);
  writeFileSync(join(dir, "android/app/src/debug/AndroidManifest.xml"),
    `<manifest><uses-permission android:name="android.permission.INTERNET" /></manifest>`);
  writeFileSync(join(dir, "android/app/build.gradle"), gradle);
  return dir;
}

test("B4: patch-android strips paired INTERNET, patches debug manifest, stamps version", () => {
  const dir = fakeAndroidProject("android { defaultConfig { versionCode 1\n versionName \"0.0.1\" } }");
  try {
    const r = spawnSync(process.execPath, [join(dir, "scripts/patch-android.mjs")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const main = readFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), "utf8");
    assert.doesNotMatch(main, /INTERNET/);
    assert.match(main, /ACCESS_NETWORK_STATE/, "other permissions untouched");
    assert.match(main, /usesCleartextTraffic="false"/);
    const debug = readFileSync(join(dir, "android/app/src/debug/AndroidManifest.xml"), "utf8");
    assert.doesNotMatch(debug, /INTERNET/);
    const gradle = readFileSync(join(dir, "android/app/build.gradle"), "utf8");
    assert.match(gradle, /versionCode 10101\b/);
    assert.match(gradle, /versionName "1\.1\.1"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("B4: patch-android fails loudly and writes nothing when version fields are missing", () => {
  const dir = fakeAndroidProject("android { defaultConfig { } }");
  try {
    const before = readFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), "utf8");
    const r = spawnSync(process.execPath, [join(dir, "scripts/patch-android.mjs")], { encoding: "utf8" });
    assert.notEqual(r.status, 0, "must exit non-zero");
    assert.match(r.stderr, /versionCode/);
    assert.equal(readFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), "utf8"), before,
      "manifest untouched on failure");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("B5: Android CI installs Pillow and has no silent icon fallback", () => {
  const yml = read(".github/workflows/android.yml");
  assert.match(yml, /actions\/setup-python@/);
  assert.match(yml, /pip install pillow/);
  assert.doesNotMatch(yml, /ImportError/);
  assert.doesNotMatch(yml, /shutil\.copy/);
  assert.match(yml, /ic_launcher_round\.png/);
  assert.match(yml, /ic_launcher_foreground\.png/);
});

function tripWith(itinerary) {
  return Core.sanitizeTrip({
    id: "t1", title: "Test", destination: "Lisbon", country: "Portugal",
    startDate: "2027-03-10", endDate: "2027-03-15", timezone: "Europe/Lisbon",
    budget: { amount: 1000, currency: "EUR" }, rates: {},
    itinerary, bookings: [], documents: [], expenses: [], packing: [], places: [], notesList: []
  }, Object.create(null));
}

test("M2: tight transfer is not hidden by an overlapping item in between", () => {
  const trip = tripWith([
    { title: "Flight", date: "2027-03-10", time: "09:00", endTime: "10:00" },
    { title: "Long tour", date: "2027-03-10", time: "09:30", endTime: "11:00" },
    { title: "Train", date: "2027-03-10", time: "10:20", endTime: "10:40" }
  ]);
  const tight = Core.itineraryWarnings(trip).filter((w) => w.kind === "tight");
  assert.equal(tight.length, 1);
  assert.equal(tight[0].a, "Flight");
  assert.equal(tight[0].b, "Train");
  assert.equal(tight[0].gapMinutes, 20);
  /* Neighbour behaviour unchanged: plain tight pair warns, wide gap does not. */
  const plain = tripWith([
    { title: "A", date: "2027-03-10", time: "09:00", endTime: "10:00" },
    { title: "B", date: "2027-03-10", time: "10:30", endTime: "11:00" },
    { title: "C", date: "2027-03-10", time: "12:00", endTime: "13:00" }
  ]);
  const plainTight = Core.itineraryWarnings(plain).filter((w) => w.kind === "tight");
  assert.equal(plainTight.length, 1);
  assert.equal(plainTight[0].a, "A");
});

test("M3: failed undo snapshot keeps the previous snapshot", () => {
  const app = read("app.js");
  const start = app.indexOf("function snapshotUndo");
  const end = app.indexOf("function withUndoOrConfirm");
  assert.ok(start >= 0 && end > start);
  function run(quota, previous) {
    const store = new Map();
    if (previous !== null) store.set("undo", previous);
    const sandbox = {
      state: { trips: [{ title: "x".repeat(200) }] },
      UNDO_KEY: "undo",
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        removeItem: (k) => store.delete(k),
        setItem: (k, v) => {
          let total = v.length;
          for (const [key, val] of store) if (key !== k) total += val.length;
          if (total > quota) throw new Error("QuotaExceededError");
          store.set(k, v);
        }
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(app.slice(start, end) + "\n;this.__snap = snapshotUndo;", sandbox);
    return { ok: sandbox.__snap("before delete"), store };
  }
  const previous = JSON.stringify({ label: "old", state: { trips: [] } });
  /* New payload alone exceeds quota: old snapshot must survive. */
  let r = run(previous.length + 10, previous);
  assert.equal(r.ok, false);
  assert.equal(r.store.get("undo"), previous, "previous undo snapshot preserved");
  /* Payload fits only after freeing the old snapshot: retry succeeds. */
  r = run(400, previous);
  assert.equal(r.ok, true);
  assert.match(r.store.get("undo"), /before delete/);
});
