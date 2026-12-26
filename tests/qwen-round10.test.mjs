/* TravelForge Qwen round-10 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8");
const app = read("app.js");

function fakeAndroidProject(mainManifest, debugManifest) {
  const dir = mkdtempSync(join(tmpdir(), "tf-patch10-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "android/app/src/main"), { recursive: true });
  mkdirSync(join(dir, "android/app/src/debug"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.1.1" }));
  writeFileSync(join(dir, "scripts/patch-android.mjs"), read("mobile/scripts/patch-android.mjs"));
  writeFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), mainManifest);
  if (debugManifest) writeFileSync(join(dir, "android/app/src/debug/AndroidManifest.xml"), debugManifest);
  writeFileSync(join(dir, "android/app/build.gradle"),
    "android { defaultConfig { versionCode 1\n versionName \"0.0.1\" } }");
  return dir;
}

test("patch-android disables backup and writes extraction rules, idempotently", () => {
  const dir = fakeAndroidProject(
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
       <uses-permission android:name="android.permission.INTERNET" />
       <application android:label="TravelForge" android:allowBackup="true"
         android:dataExtractionRules="@xml/wrong" android:usesCleartextTraffic="true">
       </application>
     </manifest>`,
    `<manifest><application android:allowBackup="true"></application></manifest>`);
  try {
    for (let run = 0; run < 2; run++) {
      const r = spawnSync(process.execPath, [join(dir, "scripts/patch-android.mjs")], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
    }
    const main = readFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), "utf8");
    for (const attr of ['android:allowBackup="false"',
      'android:dataExtractionRules="@xml/data_extraction_rules"',
      'android:fullBackupContent="@xml/full_backup_content"',
      'android:usesCleartextTraffic="false"']) {
      assert.equal(main.split(attr).length - 1, 1, attr + " exactly once after two runs");
    }
    assert.doesNotMatch(main, /allowBackup="true"|INTERNET/);
    const debug = readFileSync(join(dir, "android/app/src/debug/AndroidManifest.xml"), "utf8");
    assert.match(debug, /android:allowBackup="false"/, "debug overlay cannot re-enable backup");
    const rules = readFileSync(join(dir, "android/app/src/main/res/xml/data_extraction_rules.xml"), "utf8");
    assert.match(rules, /<cloud-backup>/);
    assert.match(rules, /<device-transfer>/);
    for (const domain of ["root", "file", "database", "sharedpref", "external"]) {
      assert.equal(rules.split(`<exclude domain="${domain}" path="." />`).length - 1, 2,
        domain + " excluded from cloud backup and device transfer");
    }
    const legacy = readFileSync(join(dir, "android/app/src/main/res/xml/full_backup_content.xml"), "utf8");
    assert.match(legacy, /<full-backup-content>/);
    assert.equal((legacy.match(/<exclude /g) || []).length, 5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("patch-android fails and writes nothing when application element is missing", () => {
  const dir = fakeAndroidProject(`<manifest></manifest>`, null);
  try {
    const r = spawnSync(process.execPath, [join(dir, "scripts/patch-android.mjs")], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /could not force android:/);
    assert.equal(existsSync(join(dir, "android/app/src/main/res/xml/data_extraction_rules.xml")), false,
      "no rules file written on failure");
    assert.equal(readFileSync(join(dir, "android/app/src/main/AndroidManifest.xml"), "utf8"),
      `<manifest></manifest>`, "manifest untouched on failure");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Reveal/Hide re-renders in place: scroll and same-item focus kept", () => {
  const start = app.indexOf("function renderKeepingReveal");
  const end = app.indexOf("function tripById");
  assert.ok(start > 0 && end > start);
  const segment = app.slice(start, end);
  let buttons = [];
  const scrolls = [];
  const scroller = { scrollTop: 640 };
  const sandbox = {
    revealedSecrets: Object.create(null),
    document: { querySelectorAll: () => buttons,
      getElementById: (id) => id === "main"
        ? { get scrollTop() { return scroller.scrollTop; },
            set scrollTop(y) { scroller.scrollTop = y; scrolls.push([0, y]); } }
        : null },
    h: (tag, attrs, children) => ({ tag, attrs, children,
      getAttribute: (k) => attrs[k],
      focus(opts) { this.focusedWith = opts; } }),
    render() {
      // Simulate render(): fresh buttons, scroll reset to top.
      scroller.scrollTop = 0;
      buttons = ["bk-1", "bk-2"].map((id) => sandbox.revealButton(id));
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(segment + "\nthis.revealButton = revealButton;", sandbox);
  sandbox.render();
  scroller.scrollTop = 640; // reader scrolled down the bookings list
  buttons[1].attrs.onclick();
  assert.equal(sandbox.revealedSecrets["bk-2"], true);
  assert.equal(buttons[1].children[0], "Hide");
  assert.equal(buttons[1].focusedWith && buttons[1].focusedWith.preventScroll, true,
    "focus returns to the same item's button, not the first Reveal");
  assert.equal(buttons[0].focusedWith, undefined);
  assert.deepEqual(scrolls.at(-1), [0, 640], "scroll position restored, not top");
  scroller.scrollTop = 640;
  buttons[1].attrs.onclick();
  assert.equal(sandbox.revealedSecrets["bk-2"], undefined);
  assert.equal(buttons[1].children[0], "Reveal");
  assert.equal(buttons[1].focusedWith && buttons[1].focusedWith.preventScroll, true);
  assert.deepEqual(scrolls.at(-1), [0, 640]);
});

test("backup export warns when it exceeds the import cap; caps are byte-aligned", () => {
  const sample = Core.backupExportInfo(Core.sampleState());
  assert.equal(sample.importable, true);
  assert.equal(sample.bytes, Buffer.byteLength(sample.text, "utf8"));
  assert.equal(sample.limitBytes, 8 * 1024 * 1024);
  assert.ok(Core.parseImport(sample.text).trips.length >= 1, "importable export imports");

  const big = { trips: [{ id: "t", title: "Big",
    notesList: [{ id: "n", title: "N", body: "x".repeat(9 * 1024 * 1024) }] }],
    settings: {} };
  const info = Core.backupExportInfo(big);
  assert.equal(info.importable, false, "oversized export flagged before writing");
  assert.throws(() => Core.parseImport(info.text), /8 MB/);

  // Multibyte text: under the cap in UTF-16 units, over it in file bytes.
  const unicode = JSON.stringify({ app: "TravelForge", version: 1,
    trips: [{ title: "T", notes: "\u{1F600}".repeat(2200000) }] });
  assert.ok(unicode.length < Core.BACKUP_IMPORT_LIMIT_BYTES);
  assert.ok(Buffer.byteLength(unicode, "utf8") > Core.BACKUP_IMPORT_LIMIT_BYTES);
  assert.throws(() => Core.parseImport(unicode), /8 MB/,
    "import cap counts bytes, matching the file picker");

  assert.match(app, /function exportBackup\(\)/);
  assert.match(app, /too large to import back/);
  assert.match(app, /Export anyway/);
  assert.equal((app.match(/exportBackup\)/g) || []).length >= 2, true,
    "banner and Data view both use the guarded export");
  assert.doesNotMatch(app, /Core\.exportState\(state\)/,
    "no unguarded backup export path remains");
});
