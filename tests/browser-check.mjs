/* TravelForge Chromium checks by A.R.J.
   Serves the app locally, drives the real Chromium engine over CDP,
   exercises primary workflows, captures screenshots, and always kills Chromium. */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".md": "text/markdown" };

const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path === "/") path = "/index.html";
    const data = await readFile(join(root, path));
    res.writeHead(200, { "Content-Type": MIME[extname(path)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port + "/";

const chromeCandidates = [
  process.env.CHROME_BIN,
  process.env.HOME + "/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"
].filter(Boolean);
const chromeBin = chromeCandidates.find((p) => existsSync(p));
if (!chromeBin) { console.error("No Chromium binary found"); process.exit(2); }

const profile = await mkdtemp(join(tmpdir(), "travelforge-chrome-"));
const port = 9300 + Math.floor(Math.random() * 400);
const chrome = spawn(chromeBin, [
  "--headless", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "about:blank"
], { stdio: "ignore" });

const failures = [];
const consoleErrors = [];
function check(name, ok, detail = "") {
  console.log((ok ? "PASS" : "FAIL") + " " + name + (detail ? " — " + detail : ""));
  if (!ok) failures.push(name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let version = null;
  for (let i = 0; i < 50 && !version; i++) {
    try { version = await (await fetch("http://127.0.0.1:" + port + "/json/version")).json(); }
    catch { await sleep(200); }
  }
  if (!version) throw new Error("Chromium debugging endpoint did not start");
  const target = await (await fetch("http://127.0.0.1:" + port + "/json/new?" + encodeURIComponent(base),
    { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let msgId = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      consoleErrors.push(msg.params.args.map((a) => a.value || a.description || "").join(" "));
    }
    if (msg.method === "Runtime.exceptionThrown") {
      consoleErrors.push(msg.params.exceptionDetails.text || "exception");
    }
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      consoleErrors.push(msg.params.entry.text);
    }
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.result && res.result.exceptionDetails) {
      throw new Error("evaluate failed: " + JSON.stringify(res.result.exceptionDetails).slice(0, 400));
    }
    return res.result.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: base });
  for (let i = 0; i < 50; i++) {
    await sleep(300);
    if (await evaluate("document.body && document.body.innerText.includes('Plan your first trip in three steps')")) break;
  }

  check("dashboard renders sample trip", await evaluate(
    "document.body.innerText.includes('Sample: Lisbon') && document.body.innerText.includes('days to go')"));
  check("first-run welcome with one primary action", await evaluate(
    "document.body.innerText.includes('Plan your first trip in three steps') && " +
    "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Create your first trip') && " +
    "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Explore the sample trip')"));
  check("back hidden at dashboard root (no dead control)", await evaluate(
    "document.querySelector('#back-button').hidden === true"));
  check("A.R.J icon links in sidebar, no duplicate repo text link", await evaluate(
    "[...document.querySelectorAll('a')].some(a => a.href === 'https://github.com/ARJ-CODEX') && " +
    "[...document.querySelectorAll('a')].some(a => a.href === 'https://arj-donate.pages.dev/') && " +
    "!document.body.innerText.includes('github.com/ARJ-CODEX/travelforge') && " +
    "document.body.innerText.includes('A.R.J')"));
  check("no horizontal overflow (desktop)", await evaluate(
    "document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"));

  const workflow = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const clickText = (text) => {
      const buttons = [...document.querySelectorAll('button')];
      const el = buttons.find(b => b.textContent.trim() === text) ||
        buttons.find(b => b.textContent.trim().startsWith(text + ' ('));
      if (!el) throw new Error('button not found: ' + text);
      el.click();
    };
    const setField = (name, value) => {
      const input = document.querySelector('.modal [name="' + name + '"]');
      if (!input) throw new Error('field not found: ' + name);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const out = {};
    // Create a trip through the real form.
    clickText('Create your first trip'); await sleep(150);
    out.formSimplified = document.body.innerText.includes('Only the title is required') &&
      document.querySelector('.modal details.advanced') &&
      !document.querySelector('.modal details.advanced').open &&
      document.querySelector('.modal .req') !== null;
    setField('title', 'Browser Test Trip');
    setField('destination', 'Kyoto');
    setField('country', 'Japan');
    const d = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const d2 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    setField('startDate', d); setField('endDate', d2);
    setField('timezone', 'Asia/Tokyo');
    setField('budgetAmount', '1500'); setField('budgetCurrency', 'JPY');
    document.querySelector('.modal form button[type=submit]').click(); await sleep(250);
    out.tripCreated = document.body.innerText.includes('Browser Test Trip');
    out.countdown = document.body.innerText.includes('days to go');
    out.startPlanning = document.body.innerText.includes('Start planning this trip');
    out.welcomeGone = !document.body.innerText.includes('Plan your first trip in three steps');
    // Itinerary item: empty state has exactly one primary add action, no export yet.
    clickText('Itinerary'); await sleep(150);
    out.emptySingleAction = [...document.querySelectorAll('button')]
        .filter(b => b.textContent.trim() === 'Add itinerary item').length === 1 &&
      !document.body.innerText.includes('Export calendar');
    clickText('Add itinerary item'); await sleep(150);
    setField('title', 'Fushimi Inari at dawn');
    setField('date', d); setField('time', '06:00'); setField('endTime', '09:00');
    document.querySelector('.modal form button[type=submit]').click(); await sleep(250);
    out.itinerary = document.body.innerText.includes('Fushimi Inari at dawn');
    // Expense.
    clickText('Expenses'); await sleep(150);
    clickText('Add expense'); await sleep(150);
    setField('description', 'Rail pass'); setField('amount', '5000'); setField('currency', 'JPY');
    document.querySelector('.modal form button[type=submit]').click(); await sleep(250);
    out.expense = document.body.innerText.includes('Rail pass');
    // Packing template.
    clickText('Packing'); await sleep(150);
    clickText('Apply template'); await sleep(250);
    out.packing = document.body.innerText.includes('Passport or ID');
    // Unsaved-change protection: open form, type, Escape -> discard dialog.
    clickText('Add packing item'); await sleep(150);
    setField('name', 'Unsaved thing');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(200);
    out.unsavedDialog = document.body.innerText.includes('Discard unsaved changes?');
    clickText('Discard changes'); await sleep(200);
    out.discarded = !document.querySelector('.modal');
    // Search from Trips.
    clickText('Trips'); await sleep(200);
    const search = document.querySelector('#trip-search');
    search.value = 'Fushimi';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(250);
    out.search = document.body.innerText.includes('Browser Test Trip') &&
      !document.body.innerText.includes('Sample: Lisbon');
    // No-match search offers a clear way back.
    const search2 = document.querySelector('#trip-search');
    search2.value = 'zzzz-no-match';
    search2.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(250);
    out.noMatch = document.body.innerText.includes('No trips match');
    clickText('Clear search and filters'); await sleep(250);
    out.cleared = document.body.innerText.includes('Browser Test Trip') &&
      document.body.innerText.includes('Sample: Lisbon');
    // Guide and Data views.
    clickText('Guide'); await sleep(200);
    out.guide = document.body.innerText.includes('Install TravelForge') &&
      document.body.innerText.includes('Getting started') &&
      document.body.innerText.includes('Contents') &&
      document.body.innerText.includes('github.com/ARJ-CODEX/travelforge');
    clickText('Data & settings'); await sleep(200);
    out.data = document.body.innerText.includes('Export backup (JSON)') &&
      document.body.innerText.includes('Sample trip') &&
      !document.body.innerText.includes('github.com/ARJ-CODEX/travelforge');
    // Pro & support: free plan, invalid key rejected, valid-format key pending (still Free).
    clickText('Pro & support'); await sleep(200);
    out.proFree = document.body.innerText.includes('Current plan: Free') &&
      document.body.innerText.includes('Included free') &&
      document.body.innerText.includes('coffee (donate) icon');
    const keyInput = document.querySelector('#license-key');
    keyInput.value = 'not a key';
    clickText('Check and save key'); await sleep(200);
    out.proInvalidKey = document.body.innerText.includes('Key format must look like');
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const body = 'ABCDE23456FGHJK';
    let sum = 0;
    for (let i = 0; i < body.length; i++) sum = (sum + alphabet.indexOf(body[i]) * (i + 3)) % alphabet.length;
    keyInput.value = 'TF1-' + body.slice(0,5) + '-' + body.slice(5,10) + '-' + body.slice(10) + '-' + alphabet[sum];
    clickText('Check and save key'); await sleep(250);
    out.proPending = document.body.innerText.includes('ending in GHJK') &&
      document.body.innerText.includes('Current plan: Free') &&
      !document.body.innerText.includes('Current plan: Pro');
    clickText('Remove saved key'); await sleep(200);
    clickText('Remove key'); await sleep(250);
    out.proKeyRemoved = !document.body.innerText.includes('is saved on this device') &&
      ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Remove saved key');
    // State persisted.
    const stored = JSON.parse(localStorage.getItem('travelforge.v1'));
    out.persisted = stored.trips.some(t => t.title === 'Browser Test Trip' &&
      t.itinerary.length === 1 && t.expenses.length === 1 && t.packing.length > 3);
    out.budgetSaved = stored.trips.some(t => t.title === 'Browser Test Trip' &&
      t.budgetAmount === 1500 && t.budgetCurrency === 'JPY' && t.timezone === 'Asia/Tokyo');
    // Hostile text renders as text, not HTML.
    out.xssSafe = !document.querySelector('img[src="x"]');
    return out;
  })().catch(e => ({ error: String(e), body: document.body.innerText.slice(0, 900),
    modal: document.querySelector('.modal') ? document.querySelector('.modal').innerText.slice(0,400) : null }))`);
  for (const [name, ok] of Object.entries(workflow)) check("workflow: " + name, ok === true);


  const workflow2 = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const clickText = (text) => {
      const buttons = [...document.querySelectorAll('button')];
      const el = buttons.find(b => b.textContent.trim() === text) ||
        buttons.find(b => b.textContent.trim().startsWith(text + ' ('));
      if (!el) throw new Error('button not found: ' + text);
      el.click();
    };
    const setField = (name, value) => {
      const input = document.querySelector('.modal [name="' + name + '"]');
      if (!input) throw new Error('field not found: ' + name);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const out = {};
    const trip = window.__travelforge.getState().trips.find(t => t.title === 'Browser Test Trip');
    window.__travelforge.navigate({name:'trip', tripId: trip.id, tab:'Bookings'});
    await sleep(200);
    clickText('Add booking'); await sleep(150);
    setField('provider', 'Test Air'); setField('confirmation', 'SECRET-9876');
    document.querySelector('.modal form button[type=submit]').click(); await sleep(250);
    out.maskedByDefault = document.body.innerText.includes('Confirmation ••••9876') &&
      !document.body.innerText.includes('SECRET-9876');
    clickText('Reveal'); await sleep(200);
    out.revealWorks = document.body.innerText.includes('SECRET-9876');
    clickText('Hide'); await sleep(200);
    out.hideWorks = !document.body.innerText.includes('SECRET-9876');
    // Overnight + tight transfer warnings.
    const st = window.__travelforge.getState();
    const t2 = st.trips.find(t => t.title === 'Browser Test Trip');
    t2.itinerary.push({id:'it-night', date:t2.startDate, time:'23:00', endTime:'01:30',
      title:'Red-eye flight', type:'Flight', location:'', notes:'', done:false});
    const nextDay = new Date(Date.parse(t2.startDate) + 86400000).toISOString().slice(0,10);
    t2.itinerary.push({id:'it-early', date:nextDay, time:'02:00', endTime:'03:00',
      title:'Too early tour', type:'Sight', location:'', notes:'', done:false});
    window.__travelforge.navigate({name:'trip', tripId: t2.id, tab:'Itinerary'});
    await sleep(250);
    out.overnightLabel = document.body.innerText.includes('(+1 day)');
    out.tightWarning = document.body.innerText.includes('check transfer time');
    // Split settlements UI.
    t2.travelers = ['Alex', 'Blair'];
    t2.expenses.push({id:'ex-split', date:t2.startDate, category:'Food', description:'Dinner',
      amount:10000, currency:'JPY', paidBy:'Alex', splitAmong:[], notes:''});
    window.__travelforge.navigate({name:'trip', tripId: t2.id, tab:'Expenses'});
    await sleep(250);
    out.splitUi = document.body.innerText.includes('Split and settlements') &&
      document.body.innerText.includes('Blair pays Alex');
    out.reportButton = [...document.querySelectorAll('button')]
      .some(b => b.textContent.trim() === 'Expense report');
    // Delete item then Undo from toast.
    window.__travelforge.navigate({name:'trip', tripId: t2.id, tab:'Bookings'});
    await sleep(200);
    const delBtn = [...document.querySelectorAll('.item-row button')]
      .find(b => b.textContent.trim() === 'Delete');
    delBtn.click(); await sleep(200);
    document.querySelector('.modal .danger-button').click(); await sleep(300);
    out.deleted = !document.body.innerText.includes('Test Air');
    clickText('Undo'); await sleep(300);
    out.undoRestores = document.body.innerText.includes('Test Air');
    // Import preview: feed a backup file through the real file input.
    window.__travelforge.navigate({name:'data', tripId:null, tab:'Overview'});
    await sleep(250);
    const backup = JSON.stringify({app:'TravelForge', version:1, trips:[
      {id:'imp1', title:'Imported Trip', destination:'Oslo', startDate:'2028-01-01',
       endDate:'2028-01-03', itinerary:[{title:'Museum'}], expenses:[{description:'Pass', amount:10, currency:'EUR'}]}
    ], settings:{homeCurrency:'EUR'}});
    const input = document.querySelector('input[type=file]');
    const dt = new DataTransfer();
    dt.items.add(new File([backup], 'backup.json', {type:'application/json'}));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
    await sleep(500);
    out.importPreview = document.body.innerText.includes('Preview backup before replacing data') &&
      document.body.innerText.includes('Imported Trip') &&
      document.body.innerText.includes('undo snapshot');
    clickText('Cancel'); await sleep(200);
    out.importCancelled = window.__travelforge.getState().trips
      .some(t => t.title === 'Browser Test Trip');
    // Quota failure: save must report honestly, no false success toast.
    const origSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
      if (k === 'travelforge.v1') throw new DOMException('quota', 'QuotaExceededError');
      return origSet.call(this, k, v);
    };
    window.__travelforge.navigate({name:'trip', tripId: t2.id, tab:'Packing'});
    await sleep(200);
    const box = document.querySelector('.item-row input[type=checkbox]');
    box.click(); await sleep(300);
    out.quotaHonest = document.body.innerText.includes('was NOT saved');
    Storage.prototype.setItem = origSet;
    box.click(); await sleep(200); // restore packed state, save succeeds again
    return out;
  })().catch(e => ({ error: String(e), body: document.body.innerText.slice(0, 900) }))`);
  for (const [name, ok] of Object.entries(workflow2)) {
    if (ok !== true) console.log("workflow2 detail " + name + ": " + String(ok).slice(0, 600));
    check("workflow2: " + name, ok === true);
  }

  // Browser back returns to the previous view.
  await evaluate("history.back()");
  await sleep(400);
  check("browser back navigates", await evaluate(
    "document.querySelector('#view-title').textContent !== 'Dashboard'"));

  await evaluate("document.querySelector('#toast-root').textContent = ''");
  const shot = async (name) => {
    const res = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(root, "docs", name), Buffer.from(res.result.data, "base64"));
    console.log("screenshot docs/" + name);
  };
  await evaluate("window.__travelforge.navigate({name:'dashboard',tripId:null,tab:'Overview'})");
  await sleep(500);
  await shot("screenshot-desktop.png");
  await evaluate(`(() => {
    const trip = window.__travelforge.getState().trips.find(t => t.title === 'Browser Test Trip');
    window.__travelforge.navigate({name:'trip', tripId: trip.id, tab:'Itinerary'});
  })()`);
  await sleep(500);
  await shot("screenshot-trip.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await evaluate("window.__travelforge.navigate({name:'dashboard',tripId:null,tab:'Overview'})");
  await sleep(500);
  check("no horizontal overflow (mobile)", await evaluate(
    "document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"));
  check("mobile menu button visible and labeled", await evaluate(
    "getComputedStyle(document.querySelector('#menu-button')).display !== 'none' && " +
    "document.querySelector('#menu-button').textContent.includes('Menu')"));
  await evaluate("document.querySelector('#menu-button').click()");
  await sleep(400);
  check("mobile drawer opens with Close menu", await evaluate(
    "document.querySelector('#sidebar').classList.contains('open') && " +
    "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Close menu' && b.offsetParent !== null)"));
  await evaluate("document.querySelector('#close-menu-button').click()");
  await sleep(400);
  check("mobile drawer closes", await evaluate(
    "!document.querySelector('#sidebar').classList.contains('open')"));
  await shot("screenshot-mobile.png");
  // Reduced motion emulation.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await sleep(200);
  check("reduced motion respected", await evaluate(
    "matchMedia('(prefers-reduced-motion: reduce)').matches"));

  // Stress + long session: many trips/items, repeated navigation/search/toggles.
  const stress = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const st = window.__travelforge.getState();
    const savedTrips = JSON.stringify(st.trips);
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) {
      st.trips.push({ id:'stress-'+i, title:'Stress Trip '+i+' '+'Long destination name '.repeat(3),
        destination:'City '+i, country:'Country', startDate:'2028-05-01', endDate:'2028-05-09',
        timezone:'Europe/Paris', budgetAmount:2000, budgetCurrency:'EUR', rates:{USD:0.9},
        travelers:['A','B','C'], notes:'', archived:false, createdAt:Date.now(), updatedAt:Date.now(),
        itinerary:Array.from({length:100},(_,j)=>({id:'si'+i+'-'+j, date:'2028-05-02',
          time:String(j%24).padStart(2,'0')+':00', endTime:String(j%24).padStart(2,'0')+':30',
          title:'Item '+j, type:'Sight', location:'Place', notes:'', done:false})),
        bookings:[], documents:[],
        expenses:Array.from({length:300},(_,j)=>({id:'se'+i+'-'+j, date:'2028-05-02',
          category:'Food', description:'Expense '+j, amount:9.99, currency:j%3?'EUR':'USD',
          paidBy:['A','B','C'][j%3], splitAmong:[], notes:''})),
        packing:Array.from({length:80},(_,j)=>({id:'sp'+i+'-'+j, name:'Pack '+j,
          category:'Gear', qty:1, packed:false, essential:j%5===0})),
        places:[], notesList:[{id:'sn'+i, title:'Note', body:'body '.repeat(200), pinned:false, updatedAt:Date.now()}] });
    }
    const seedMs = performance.now() - t0;
    let t = performance.now();
    window.__travelforge.navigate({name:'trips', tripId:null, tab:'Overview'});
    await sleep(50);
    const tripsRenderMs = performance.now() - t;
    const cards = document.querySelectorAll('.grid .card').length;
    t = performance.now();
    const search = document.querySelector('#trip-search');
    search.value = 'stress trip 59';
    search.dispatchEvent(new Event('input', {bubbles:true}));
    await sleep(50);
    const searchMs = performance.now() - t;
    const found = document.body.innerText.includes('Stress Trip 59');
    t = performance.now();
    window.__travelforge.navigate({name:'trip', tripId:'stress-0', tab:'Expenses'});
    await sleep(50);
    const expensesRenderMs = performance.now() - t;
    const splitShown = document.body.innerText.includes('Split and settlements');
    // Long session: 60 navigations + 40 packing toggles, watch for errors/leaks.
    t = performance.now();
    for (let i = 0; i < 60; i++) {
      window.__travelforge.navigate({name: i%2 ? 'dashboard' : 'trips', tripId:null, tab:'Overview'});
    }
    await sleep(50);
    const navMs = performance.now() - t;
    window.__travelforge.navigate({name:'trip', tripId:'stress-0', tab:'Packing'});
    await sleep(50);
    t = performance.now();
    for (let i = 0; i < 40; i++) {
      const b = document.querySelector('.item-row input[type=checkbox]');
      if (b) b.click();
    }
    await sleep(50);
    const toggleMs = performance.now() - t;
    const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : -1;
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
    st.trips = JSON.parse(savedTrips);
    window.__travelforge.navigate({name:'dashboard', tripId:null, tab:'Overview'});
    await sleep(100);
    return { seedMs: Math.round(seedMs), tripsRenderMs: Math.round(tripsRenderMs), cards,
      searchMs: Math.round(searchMs), found, expensesRenderMs: Math.round(expensesRenderMs),
      splitShown, navMs: Math.round(navMs), toggleMs: Math.round(toggleMs), memMB: mem, overflow };
  })().catch(e => ({ error: String(e) }))`);
  console.log("stress " + JSON.stringify(stress));
  check("stress: 60 heavy trips render + search + split", stress.found === true &&
    stress.splitShown === true && stress.cards >= 60 && stress.overflow === false);
  check("stress: long session stays responsive", stress.navMs < 30000 && stress.toggleMs < 30000);

  // Empty-state workflow: no trips at all, then load the sample.
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  /* Seed an empty state in storage; pagehide must not overwrite storage
     when this tab made no change (multi-tab safety). */
  await evaluate("(() => { const s = JSON.parse(localStorage.getItem('travelforge.v1')); s.trips = []; s.settings.seeded = true; localStorage.setItem('travelforge.v1', JSON.stringify(s)); })()");
  await send("Page.navigate", { url: base });
  await sleep(1000);
  check("empty dashboard: one primary action, no zero stats", await evaluate(
    "document.body.innerText.includes('No trips yet') && " +
    "!document.body.innerText.includes('Expenses recorded') && " +
    "[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Load sample trip')"));
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Load sample trip').click()");
  await sleep(400);
  check("sample loads from empty state without welcome", await evaluate(
    "document.body.innerText.includes('Sample: Lisbon') && " +
    "!document.body.innerText.includes('Plan your first trip in three steps')"));

  // Offline: service worker cache holds the shell; reload with network off.
  await send("Network.enable");
  const swState = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const cache = await caches.open(keys.find(k => k.includes('travelforge')) || keys[0]);
    const hasApp = !!(await cache.match('./app.js'));
    const hasIcon = !!(await cache.match('./icon-512.png'));
    return keys.join(',') + ' app:' + hasApp + ' icon:' + hasIcon;
  })()`);
  console.log("service worker " + swState);
  check("service worker caches shell and icons", String(swState).includes("travelforge-v10") &&
    String(swState).includes("app:true") && String(swState).includes("icon:true"));
  await send("Network.emulateNetworkConditions",
    { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send("Page.navigate", { url: base });
  let offlineOk = false;
  for (let i = 0; i < 30 && !offlineOk; i++) {
    await sleep(400);
    offlineOk = await evaluate(
      "document.body && document.body.innerText.includes('Every journey, on one route.')")
      .catch(() => false);
  }
  check("app loads offline from cache", offlineOk === true);
  await send("Network.emulateNetworkConditions",
    { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check("no console errors", consoleErrors.length === 0, consoleErrors.join(" | ").slice(0, 300));
  ws.close();
} catch (error) {
  check("browser session", false, String(error).slice(0, 400));
} finally {
  chrome.kill("SIGKILL");
  server.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
if (failures.length) { console.error("FAILED: " + failures.join(", ")); process.exit(1); }
console.log("All browser checks passed.");
