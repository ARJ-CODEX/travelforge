/* TravelForge Qwen round-13 regression tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const root = fileURLToPath(new URL("..", import.meta.url));
const app = readFileSync(root + "app.js", "utf8");

/* ---- 1) Delete-without-undo second dialog re-checks the epoch ---- */
function undoHarness() {
  const s1 = app.indexOf("function staleEpoch");
  const e1 = app.indexOf("var state = loadState();", s1);
  const s2 = app.indexOf("function withUndoOrConfirm");
  const e2 = app.indexOf("function readUndo", s2);
  assert.ok(s1 > 0 && e1 > s1 && s2 > 0 && e2 > s2);
  const toasts = [];
  let confirmCb = null;
  const sandbox = {
    console,
    render: () => {},
    snapshotUndo: () => false, /* storage full: forces the second dialog */
    confirmDialog: (title, body, label, cb) => { confirmCb = cb; },
    toast: (m, e) => toasts.push([m, !!e])
  };
  vm.createContext(sandbox);
  vm.runInContext(
    "var stateEpoch=0;\n" + app.slice(s1, e1) + app.slice(s2, e2) +
    "\n;this.__api={withUndoOrConfirm,bump:()=>{stateEpoch++;},epoch:()=>stateEpoch};",
    sandbox);
  return { api: sandbox.__api, toasts, confirm: () => confirmCb() };
}

test("round13 delete-without-undo aborts when another tab wrote during the second dialog", () => {
  const h = undoHarness();
  let acted = null;
  h.api.withUndoOrConfirm("trip before deletion", h.api.epoch(), (hasUndo) => { acted = hasUndo; });
  h.api.bump(); /* adoptRemote replaced state while the dialog was open */
  h.confirm();
  assert.equal(acted, null, "newer other-tab data must not be deleted without undo");
  assert.ok(h.toasts.some(([m, e]) => e && /NOT saved/.test(m)), "honest stale toast");
});

test("round13 delete-without-undo still runs when nothing changed meanwhile", () => {
  const h = undoHarness();
  let acted = null;
  h.api.withUndoOrConfirm("all data before deletion", h.api.epoch(), (hasUndo) => { acted = hasUndo; });
  h.confirm();
  assert.equal(acted, false);
});

test("round13 delete-all captures and checks the epoch like trip/item deletion", () => {
  const i = app.indexOf('button("Delete all data"');
  const slice = app.slice(i, i + 700);
  assert.match(slice, /var epochAtOpen = stateEpoch;/);
  assert.match(slice, /staleEpoch\(epochAtOpen, "deletion"\)/);
  assert.match(slice, /withUndoOrConfirm\("all data before deletion", epochAtOpen,/);
});

/* ---- 2) Exit flushes debounced changes and respects flush failure ---- */
function exitHarness() {
  const start = app.indexOf("var exitFlushFailedOnce");
  const end = app.indexOf("function showDialog", start);
  assert.ok(start > 0 && end > start);
  const toasts = [], closed = [];
  const ctl = { flushFails: false, flushed: 0 };
  const sandbox = {
    console, window: {}, document: { contains: () => false },
    toast: (m, e) => toasts.push([m, !!e]),
    settingsDirty: () => false,
    flushSave: () => {
      ctl.flushed++;
      if (ctl.flushFails) { sandbox.__set(true, true, null); }
      else { sandbox.__set(false, false, null); }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(
    "var inFlight=0,unsavedWarning=false,storageDirty=false,saveTimer=null,modalStack=[];" +
    "var open=true,settle=null,backdropEl=null,lastFocus=null;\n" +
    app.slice(start, end) +
    "\n;this.__api={warning,exitNow,set:(d,t)=>{storageDirty=d;saveTimer=t;}," +
    "get:()=>({unsavedWarning,storageDirty})};",
    sandbox);
  /* closeDialog inside the slice resolves via settle; capture it. */
  sandbox.__set = (dirty, warn, timer) => {
    vm.runInContext(
      `storageDirty=${dirty};unsavedWarning=${warn};saveTimer=${timer === null ? "null" : timer};`,
      sandbox);
  };
  vm.runInContext("settle=(r)=>{globalThis.__closed=r;};", sandbox);
  return { api: sandbox.__api, toasts, ctl, sandbox,
    closed: () => sandbox.__closed };
}

test("round13 exit warning flushes a debounced change instead of discarding it", () => {
  const h = exitHarness();
  h.api.set(true, 123); /* toggle inside the 250ms debounce */
  assert.equal(h.api.warning(), null, "flushed change needs no warning");
  assert.equal(h.ctl.flushed, 1);
  assert.equal(h.api.get().storageDirty, false);
});

test("round13 exit warning reports a debounced change whose flush fails", () => {
  const h = exitHarness();
  h.ctl.flushFails = true;
  h.api.set(true, 123);
  assert.match(h.api.warning(), /has not been saved/);
});

test("round13 exitNow does not close over a failed flush; second Exit discards knowingly", () => {
  const h = exitHarness();
  h.ctl.flushFails = true;
  h.api.set(true, null);
  h.api.exitNow();
  assert.equal(h.closed(), undefined, "first Exit must not close over the lost change");
  assert.ok(h.toasts.some(([m, e]) => e && /did not exit/.test(m)));
  h.api.exitNow();
  assert.equal(h.closed(), true, "second Exit is the informed discard");
});

test("round13 exitNow closes normally when the flush succeeds", () => {
  const h = exitHarness();
  h.api.set(true, 123);
  h.api.exitNow();
  assert.equal(h.closed(), true);
  assert.equal(h.api.get().storageDirty, false);
});
