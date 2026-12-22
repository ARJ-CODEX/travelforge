/* TravelForge application by A.R.J. Offline-first; all data stays on this device. */
(function () {
  "use strict";
  var Core = window.TravelForgeCore;
  var STORAGE_KEY = "travelforge.v1";
  var UNDO_KEY = "travelforge.v1.undo";
  var CORRUPT_KEY = "travelforge.v1.corrupt-backup";
  var saveFailed = false;
  var saveFailedAt = 0;
  var unsavedWarning = false;
  var inFlight = 0;
  function trackOperation(promise) {
    inFlight++;
    return Promise.resolve(promise).then(function (v) { inFlight--; return v; },
      function (e) { inFlight--; throw e; });
  }
  var pendingNotice = "";
  var revealedSecrets = Object.create(null);
  var NAV = [
    { name: "dashboard", label: "Dashboard", subtitle: "Your journeys at a glance" },
    { name: "trips", label: "Trips", subtitle: "Plan and open your trips" },
    { name: "guide", label: "Guide", subtitle: "How to use TravelForge" },
    { name: "pro", label: "Pro & support", subtitle: "Optional Pro plan, license key, and support" },
    { name: "data", label: "Data & settings", subtitle: "Backup, export, print, and settings" }
  ];
  var TABS = ["Overview", "Itinerary", "Bookings", "Documents", "Expenses", "Packing", "Places", "Notes"];
  var REPO_URL = "https://github.com/ARJ-CODEX/travelforge";

  var lastPersistedRaw = null;
  var storageDirty = false;
  var corruptBlocked = false;
  var saveConflict = false;
  /* Bumped whenever the whole state object is replaced (another tab's data
     adopted, undo/import/delete-all). Modal forms and delete confirmations
     capture it on open: if it changed, their closures point at detached
     trips/items and submitting would silently lose the edit, resurrect
     deleted items, or toast a false success. */
  var stateEpoch = 0;
  function staleEpoch(epoch, what) {
    if (epoch === stateEpoch) return false;
    render();
    toast("TravelForge data changed in another tab, so this " + what +
      " was NOT saved. The latest data is shown; please redo it if still needed.", true);
    return true;
  }
  var state = loadState();
  var view = { name: "dashboard", tripId: null, tab: "Overview" };
  var tripQuery = "", tripFilter = "All";
  var modalStack = [];
  var countdownTimer = null;
  var historyDepth = 0;

  function validStateShape(parsed) {
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      Array.isArray(parsed.trips) &&
      (parsed.settings === undefined ||
        (parsed.settings && typeof parsed.settings === "object" && !Array.isArray(parsed.settings)));
  }
  /* Data written by a newer TravelForge (downgraded app, other tab) must
     never be sanitized-and-overwritten by this build: unknown fields would
     be silently dropped. Treat it like unreadable data: preserve + block. */
  function newerVersionState(parsed) {
    if (!parsed || typeof parsed !== "object") return false;
    var v = typeof parsed.version === "number" ? parsed.version
      : (typeof parsed.version === "string" && /^\d+(\.\d+)?$/.test(parsed.version.trim())
        ? Number(parsed.version) : NaN);
    return v > Core.VERSION;
  }
  function preserveCorrupt(raw) {
    try {
      var existing = localStorage.getItem(CORRUPT_KEY);
      if (existing && existing !== raw) return false; /* never overwrite first quarantine; block + Data UI export/delete, then reload */
    } catch (e) { /* fall through */ }
    try { localStorage.setItem(CORRUPT_KEY, raw); return true; } catch (e) { /* retry below */ }
    /* The unreadable primary data matters more than the undo snapshot:
       free its space and try once more before giving up. */
    try { localStorage.removeItem(UNDO_KEY); localStorage.setItem(CORRUPT_KEY, raw); return true; }
    catch (e2) { return false; }
  }
  var LIST_KEYS = ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"];
  /* Items sanitizing silently deletes (non-objects, missing required
     title/provider/name) inside otherwise readable trips. Over-limit lists
     are reported separately, so counts are capped at the per-list limit. */
  function droppedItemCount(parsed, sanitized) {
    var dropped = 0, keptIdx = 0;
    var rawTrips = parsed.trips.slice(0, Core.LIMITS.trips);
    for (var i = 0; i < rawTrips.length; i++) {
      var t = rawTrips[i];
      if (!t || typeof t !== "object" || Array.isArray(t) || !Core.str(t.title, 120)) continue;
      var kept = sanitized.trips[keptIdx++];
      if (!kept) break;
      LIST_KEYS.forEach(function (k) {
        var rawLen = Array.isArray(t[k]) ? Math.min(t[k].length, Core.LIMITS.itemsPerList) : 0;
        if (rawLen > kept[k].length) dropped += rawLen - kept[k].length;
      });
    }
    return dropped;
  }
  function inspectRawState(raw) {
    try {
      var parsed = JSON.parse(raw);
      if (!validStateShape(parsed) || newerVersionState(parsed)) return null;
      var sanitized = Core.sanitizeState(parsed, true);
      if (parsed.trips.length && !sanitized.trips.length) return null;
      var overLimit = parsed.trips.length > Core.LIMITS.trips || parsed.trips.some(function (t) {
        return t && LIST_KEYS
          .some(function (k) { return Array.isArray(t[k]) && t[k].length > Core.LIMITS.itemsPerList; });
      });
      /* Partial corruption: some trips or items unreadable, the rest fine.
         Sanitizing deletes the bad ones, so without quarantine the next
         save would silently overwrite the only copy of them. */
      var droppedTrips = Math.min(parsed.trips.length, Core.LIMITS.trips) - sanitized.trips.length;
      var droppedItems = droppedItemCount(parsed, sanitized);
      return { parsed: parsed, sanitized: sanitized, overLimit: overLimit,
        partialCorrupt: droppedTrips > 0 || droppedItems > 0,
        droppedTrips: Math.max(0, droppedTrips), droppedItems: droppedItems };
    } catch (e) { return null; }
  }
  /* Deleting the preserved copy must not blindly unlock overwriting: if the
     primary key still holds unreadable/over-limit data that is not the copy
     just deleted, preserve it now (the slot is free) or stay blocked. */
  function deletePreservedCopy(deletedRaw) {
    /* Another tab may have preserved newer unreadable data since this copy
       was shown: only delete the exact bytes the user confirmed. */
    var current = null;
    try { current = localStorage.getItem(CORRUPT_KEY); } catch (e) {
      return { ok: false, blocked: corruptBlocked,
        message: "The preserved copy could not be deleted (storage unavailable)." };
    }
    if (current !== null && current !== deletedRaw) {
      return { ok: false, blocked: corruptBlocked,
        message: "The preserved copy changed in another tab, so it was not deleted. " +
          "Review the current preserved copy before deleting it." };
    }
    try { localStorage.removeItem(CORRUPT_KEY); } catch (e) { /* verified below */ }
    var remaining = null, primary = null;
    try { remaining = localStorage.getItem(CORRUPT_KEY); } catch (e) { remaining = "unknown"; }
    if (remaining) return { ok: false, blocked: corruptBlocked,
      message: "The preserved copy could not be deleted (storage unavailable)." };
    try { primary = localStorage.getItem(STORAGE_KEY); } catch (e) { primary = null; }
    if (!primary) { corruptBlocked = false;
      return { ok: true, blocked: false, message: "Preserved unreadable data deleted." }; }
    if (primary === deletedRaw) { corruptBlocked = true;
      return { ok: true, blocked: true, message: "Preserved copy deleted, but the same unreadable " +
        "data is still the main saved data, so TravelForge will not overwrite it. Reload the app " +
        "to finish recovery." }; }
    var info = inspectRawState(primary);
    if (info && !info.overLimit && !info.partialCorrupt) { corruptBlocked = false;
      return { ok: true, blocked: false, message: "Preserved unreadable data deleted." }; }
    var preservedNow = preserveCorrupt(primary);
    corruptBlocked = !preservedNow;
    return { ok: true, blocked: corruptBlocked, message: preservedNow
      ? "Preserved copy deleted. The current unreadable saved data was preserved in its place " +
        "instead of being overwritten."
      : "Preserved copy deleted, but the current unreadable saved data still could not be " +
        "preserved, so TravelForge will not overwrite it. Free storage, then reload." };
  }
  function replaceTripById(clean) {
    var idx = state.trips.findIndex(function (t) { return t.id === clean.id; });
    if (idx < 0) return false;
    state.trips[idx] = clean;
    return true;
  }
  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* storage unavailable */ }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        /* Valid JSON with the wrong shape is still unreadable data: it must
           be preserved and reported, never silently replaced with empty. */
        if (!validStateShape(parsed)) throw new Error("Saved data has an unexpected shape.");
        if (newerVersionState(parsed)) throw new Error("Saved data was made by a newer TravelForge version.");
        var sanitized = Core.sanitizeState(parsed, true);
        if (parsed.trips.length && !sanitized.trips.length) {
          throw new Error("No readable trips in saved data.");
        }
        lastPersistedRaw = raw;
        var overLimit = parsed.trips.length > Core.LIMITS.trips || parsed.trips.some(function (t) {
          return t && ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"]
            .some(function (k) { return Array.isArray(t[k]) && t[k].length > Core.LIMITS.itemsPerList; });
        });
        if (overLimit) {
          var overLimitPreserved = preserveCorrupt(raw);
          corruptBlocked = !overLimitPreserved;
          pendingNotice = overLimitPreserved
            ? "Saved data exceeded TravelForge limits, so only the first " +
              Core.LIMITS.trips + " trips and " + Core.LIMITS.itemsPerList +
              " items per list were loaded. The complete original was preserved on this device."
            : "Saved data exceeded TravelForge limits and the complete original could not be preserved " +
              "(storage full or an earlier preserved copy exists). TravelForge will not overwrite it; " +
              "export or delete the preserved data in Data & settings, free storage, then reload.";
        } else if (Math.min(parsed.trips.length, Core.LIMITS.trips) > sanitized.trips.length ||
            droppedItemCount(parsed, sanitized) > 0) {
          /* Partial corruption: readable trips/items load, unreadable ones
             would be deleted by sanitizing — preserve the complete original
             first so the next save cannot silently destroy them. */
          var partialPreserved = preserveCorrupt(raw);
          corruptBlocked = !partialPreserved;
          pendingNotice = partialPreserved
            ? "Some saved trips or items could not be read and were not loaded. The complete " +
              "original data was preserved on this device; download it in Data & settings."
            : "Some saved trips or items could not be read and the complete original could not be " +
              "preserved (storage full or an earlier preserved copy exists). TravelForge " +
              "will not overwrite it; export or delete the preserved data in Data & " +
              "settings, free storage, then reload.";
        }
        return sanitized;
      } catch (e) {
        /* Never silently destroy unreadable data: keep the original bytes
           under a separate key so they can be recovered or inspected. If
           even that fails, block overwriting the original key entirely. */
        var preserved = preserveCorrupt(raw);
        corruptBlocked = !preserved;
        pendingNotice = preserved
          ? "Saved data could not be read, so TravelForge started fresh. " +
            "The unreadable data was preserved on this device; export a backup of new data before continuing."
          : "Saved data could not be read and could not be preserved (storage full). " +
            "TravelForge will not overwrite it; export a backup, free device storage, then reload.";
        lastPersistedRaw = raw;
        var seededAfterCorrupt = Core.sampleState();
        if (preserved) {
          try {
            var serializedSeed = JSON.stringify(seededAfterCorrupt);
            localStorage.setItem(STORAGE_KEY, serializedSeed);
            lastPersistedRaw = serializedSeed;
          } catch (e3) {
            pendingNotice += " Storage is also unavailable for new data.";
          }
        }
        return seededAfterCorrupt;
      }
    }
    var seeded = Core.sampleState();
    try {
      var serialized = JSON.stringify(seeded);
      localStorage.setItem(STORAGE_KEY, serialized);
      lastPersistedRaw = serialized;
    } catch (e) { pendingNotice = "Storage is unavailable, so changes may not be saved on this device."; }
    return seeded;
  }
  function adoptRemote(raw) {
    /* Adopting another tab's data re-renders the page, which used to steal
       focus out of an open modal (render focuses <main> and scrolls to the
       top) and reset unsaved Settings inputs to the adopted values. Capture
       that in-progress UI first and restore it after the render; the modal
       itself stays open and its stale submit is still refused by epoch. */
    var uiDraft = null;
    try {
      var activeEl = document.activeElement;
      var modalRoot = document.getElementById("modal-root");
      var currencyEl = document.getElementById("home-currency");
      var motionEl = null;
      if (currencyEl && currencyEl.closest) {
        var card = currencyEl.closest(".card");
        if (card) motionEl = card.querySelector('input[type="checkbox"]');
      }
      uiDraft = {
        scrollY: window.scrollY || 0,
        modalFocus: (modalStack.length && activeEl && modalRoot &&
          modalRoot.contains(activeEl)) ? activeEl : null,
        settings: (currencyEl && settingsDirty())
          ? { currency: currencyEl.value,
              motion: motionEl ? !!motionEl.checked : null,
              focusCurrency: activeEl === currencyEl }
          : null
      };
    } catch (e) { uiDraft = null; }
    function renderAdopted() {
      render();
      if (!uiDraft) return;
      try {
        if (uiDraft.settings) {
          var c2 = document.getElementById("home-currency");
          if (c2) {
            c2.value = uiDraft.settings.currency;
            if (uiDraft.settings.motion !== null && c2.closest) {
              var card2 = c2.closest(".card");
              var m2 = card2 ? card2.querySelector('input[type="checkbox"]') : null;
              if (m2) m2.checked = uiDraft.settings.motion;
            }
            if (uiDraft.settings.focusCurrency && c2.focus) c2.focus({ preventScroll: true });
          }
        }
        if (uiDraft.modalFocus && uiDraft.modalFocus.isConnected !== false &&
            uiDraft.modalFocus.focus) {
          uiDraft.modalFocus.focus({ preventScroll: true });
        }
        /* Always restore scroll: adopting another tab's data must not
           jump this tab to the top even with no modal/settings draft. */
        window.scrollTo(0, uiDraft.scrollY);
      } catch (e) { /* UI restore is best-effort; adopted data already shown */ }
    }
    if (raw === null || raw === undefined) {
      state = Core.emptyState();
      stateEpoch++;
      state.settings.seeded = true;
      lastPersistedRaw = null;
      storageDirty = false;
      /* The primary key is gone, so there is no unreadable original left
         to protect: a stale corruptBlocked would block every later save
         until reload even though nothing can be overwritten. */
      corruptBlocked = false;
      renderAdopted();
      return true;
    }
    var info = inspectRawState(raw);
    if (!info) {
      /* Unreadable remote data: preserve it, and if that fails block any
         later save from overwriting it with this tab's stale state. */
      var preserved = preserveCorrupt(raw);
      corruptBlocked = !preserved;
      lastPersistedRaw = raw;
      toast(preserved
        ? "TravelForge data in another tab could not be read; it was preserved on this device " +
          "instead of being overwritten. Reload to recover."
        : "TravelForge data in another tab could not be read or preserved, so this tab will " +
          "not overwrite it. Free storage, then reload.", true);
      return false;
    }
    if (info.overLimit || info.partialCorrupt) {
      var overPreserved = preserveCorrupt(raw);
      corruptBlocked = !overPreserved;
      state = info.sanitized;
      stateEpoch++;
      lastPersistedRaw = raw;
      storageDirty = false;
      renderAdopted();
      var reason = info.overLimit ? "exceeded the limits" :
        info.droppedTrips ? "contained " + info.droppedTrips + " unreadable trip(s)" :
        "contained " + info.droppedItems + " unreadable item(s)";
      toast(overPreserved
        ? "TravelForge data from another tab " + reason + ", so only part was loaded; " +
          "the complete original was preserved on this device."
        : "TravelForge data from another tab " + reason + " and the complete original " +
          "could not be preserved, so this tab will not overwrite it. Free storage, then reload.", true);
      return true;
    }
    state = info.sanitized;
    stateEpoch++;
    lastPersistedRaw = raw;
    storageDirty = false;
    /* Clean readable data now occupies the primary key, so an earlier
       corruptBlocked (unreadable/over-limit bytes that could not be
       preserved) no longer protects anything: leaving it set blocked
       every later save until reload. Any preserved copy is kept. */
    corruptBlocked = false;
    renderAdopted();
    return true;
  }
  function save() {
    saveConflict = false;
    var serialized = JSON.stringify(state);
    if (serialized === lastPersistedRaw) {
      storageDirty = false;
      saveFailed = false; unsavedWarning = false;
      return true;
    }
    if (corruptBlocked) {
      saveFailed = true; saveFailedAt = Date.now(); unsavedWarning = true;
      storageDirty = true;
      toast("This change was NOT saved: unreadable original data could not be preserved, " +
        "so TravelForge will not overwrite it. Export a backup, free storage, then reload.", true);
      return false;
    }
    /* Multi-tab safety: if another tab wrote since this tab loaded or last
       saved, never clobber it with this tab's stale state. Load the latest
       data instead and report honestly that this change was not applied. */
    var stored;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (e) { stored = undefined; }
    if (stored !== undefined && stored !== lastPersistedRaw && stored !== serialized) {
      saveConflict = true;
      saveFailed = true; saveFailedAt = Date.now(); unsavedWarning = true;
      adoptRemote(stored);
      toast("TravelForge data changed in another tab. The latest data was loaded " +
        "and this change was NOT saved, so nothing was overwritten. Please redo it if still needed.", true);
      return false;
    }
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
      lastPersistedRaw = serialized;
      storageDirty = false;
      saveFailed = false; unsavedWarning = false;
      return true;
    } catch (e) {
      saveFailed = true; saveFailedAt = Date.now(); unsavedWarning = true;
      storageDirty = true;
      toast("Storage is full or unavailable \u2014 this change was NOT saved. Export a backup from Data & settings, then delete old trips.", true);
      return false;
    }
  }
  var saveTimer = null;
  function scheduleSave() {
    storageDirty = true;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveTimer = null; save(); }, 250);
  }
  function flushSave() {
    /* Only write when this tab actually has an unsaved change. Flushing
       unconditionally on hide/pagehide let a stale tab overwrite newer
       data from another tab even when it changed nothing. */
    if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; }
    if (storageDirty) save();
  }
  /* One-level undo snapshot, taken before destructive actions (delete trip,
     delete item, delete all, restore/import). Stored separately so it
     survives a reload; restoring it swaps the snapshot with current data,
     so the undo itself can be undone. */
  function snapshotUndo(label) {
    var payload = JSON.stringify({ label: label, at: Date.now(), state: state });
    try { localStorage.setItem(UNDO_KEY, payload); return true; }
    catch (e) { /* retry below */ }
    /* Storage-full deadlock guard: freeing the old snapshot first can make
       room for the new one when the state has grown. If the new snapshot
       still does not fit, restore the old one instead of losing both. */
    var previous = null;
    try { previous = localStorage.getItem(UNDO_KEY); } catch (e0) { /* ignore */ }
    try {
      localStorage.removeItem(UNDO_KEY);
      localStorage.setItem(UNDO_KEY, payload);
      return true;
    } catch (e2) {
      if (previous !== null) {
        try { localStorage.setItem(UNDO_KEY, previous); } catch (e3) { /* best effort */ }
      }
      return false;
    }
  }
  /* When even that fails, deleting is how the user frees space, so offer an
     explicit delete-without-undo instead of blocking deletion forever. */
  function withUndoOrConfirm(label, epoch, action) {
    if (snapshotUndo(label)) { action(true); return; }
    confirmDialog("Delete without undo?",
      "Storage is full, so an undo snapshot could not be kept. Delete anyway without undo? " +
      "Export a backup first if you may need this data again.",
      "Delete without undo", function () {
        /* The second dialog is another pause: re-check the epoch, or data
           another tab wrote meanwhile would be deleted without undo. */
        if (staleEpoch(epoch, "deletion")) return;
        action(false);
      });
  }
  function readUndo() {
    try {
      var raw = localStorage.getItem(UNDO_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !validStateShape(parsed.state) || newerVersionState(parsed.state)) return null;
      return { label: String(parsed.label || "previous data"), at: parsed.at || 0,
        state: Core.sanitizeState(parsed.state, true) };
    } catch (e) { return null; }
  }
  function restoreUndo() {
    var undo = readUndo();
    if (!undo) { toast("Nothing to undo.", true); return; }
    var current = state;
    state = undo.state;
    stateEpoch++;
    if (!save()) {
      if (!saveConflict) { state = current; render(); }
      return;
    }
    try {
      localStorage.setItem(UNDO_KEY, JSON.stringify(
        { label: "data before undo", at: Date.now(), state: current }));
    } catch (e) {
      toast("Restored, but the undo swap could not be kept (storage full).", true);
      render();
      return;
    }
    render();
    toast("Restored: " + undo.label + ".");
  }
  window.addEventListener("storage", function (event) {
    if (event.key !== STORAGE_KEY || event.newValue === lastPersistedRaw) return;
    /* A pending local edit is resolved by save()'s conflict check; adopting
       here would silently discard it before it can be reported. */
    if (storageDirty || saveTimer !== null) return;
    if (adoptRemote(event.newValue)) {
      toast("TravelForge data was updated in another tab; the latest data is shown.");
    }
  });
  function $(id) { return document.getElementById(id); }
  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") el.className = attrs[k];
      else if (k === "text") el.textContent = attrs[k];
      else if (k.indexOf("on") === 0) el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return el;
  }
  function button(label, cls, onClick) {
    return h("button", { type: "button", class: cls || "secondary-button", onclick: onClick }, [label]);
  }
  function toast(message, isError, actionLabel, actionFn, force) {
    /* A failed save already showed an error; never follow it with a false
       success message for the same change. Callers toast that false success
       synchronously right after save(), so suppression is limited to a
       short window: an unrelated success a moment later (or a completed
       export, which passes force) must not be swallowed. */
    if (!isError && !force && saveFailed && Date.now() - saveFailedAt < 1000 &&
        !(actionLabel && actionFn)) { saveFailed = false; return; }
    if (saveFailed && Date.now() - saveFailedAt >= 1000) saveFailed = false;
    var root = $("toast-root");
    while (root.children.length >= 3) root.firstChild.remove();
    var t = h("div", { class: "toast" + (isError ? " error" : ""), role: "status" }, [message]);
    if (actionLabel && actionFn) {
      t.appendChild(h("button", { type: "button", class: "small-button toast-action",
        onclick: function () { t.remove(); actionFn(); } }, [actionLabel]));
    }
    root.appendChild(t);
    setTimeout(function () { t.remove(); }, actionLabel ? 10000 : 4600);
  }
  /* Confirmation codes and document references are masked by default so a
     glance at the screen (or a screenshot) does not expose them. Reveal is
     per item and lasts only for this session. */
  function secretText(id, value) {
    if (!value) return "";
    return revealedSecrets[id] ? value : Core.maskSecret(value);
  }
  /* Reveal/Hide is not navigation: render() would scroll to the top and
     focus <main>, losing the reader's place in a long bookings list.
     Re-render in place and refocus the same item's button (matched by id,
     since every Reveal button shares its aria-label). */
  function renderKeepingReveal(id) {
    var scrollY = window.scrollY || 0;
    render();
    var again = null;
    document.querySelectorAll("[data-reveal-id]").forEach(function (el) {
      if (!again && el.getAttribute("data-reveal-id") === String(id)) again = el;
    });
    if (again) again.focus({ preventScroll: true });
    window.scrollTo(0, scrollY);
  }
  function revealButton(id) {
    return h("button", { type: "button", class: "small-button",
      "data-reveal-id": id,
      "aria-label": revealedSecrets[id] ? "Hide code" : "Reveal code",
      onclick: function () {
        if (revealedSecrets[id]) delete revealedSecrets[id]; else revealedSecrets[id] = true;
        renderKeepingReveal(id);
      } }, [revealedSecrets[id] ? "Hide" : "Reveal"]);
  }
  function tripById(id) { return state.trips.find(function (t) { return t.id === id; }) || null; }
  function fmtDate(d) {
    if (!d) return "No date";
    var p = d.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(p[0], p[1] - 1, p[2])));
  }
  function isNative() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform());
  }
  function downloadNow(filename, text, type) {
    /* Android WebView ignores a[download] blob links: write via Filesystem
       and hand the file to the share sheet instead. */
    var plugins = window.Capacitor && window.Capacitor.Plugins;
    if (isNative() && plugins && plugins.Filesystem && plugins.Share) {
      /* Resolve true only after the share sheet completes: callers must not
         toast "exported" before the user actually saves/shares the file. */
      return plugins.Filesystem.writeFile({ path: filename, data: text,
        directory: "CACHE", encoding: "utf8" })
        .then(function (written) {
          return plugins.Share.share({ title: filename, files: [written.uri] });
        })
        .then(function () { return true; })
        .catch(function (e) {
          if (e && /cancel/i.test(e.message || "")) {
            toast("Export cancelled — no file was saved.", true);
            return false;
          }
          toast("Could not save that file on this device.", true);
          return false;
        });
    }
    var blob = new Blob([text], { type: type || "application/json" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return Promise.resolve(true);
  }
  function download(filename, text, type) { return trackOperation(downloadNow(filename, text, type)); }
  function exportFile(filename, text, type, successMessage) {
    download(filename, text, type).then(function (ok) { if (ok) toast(successMessage, false, null, null, true); });
  }
  /* The Data-view export select can point at a trip deleted in another tab;
     exporting it used to throw on null with no message at all. */
  function exportTripFile(trip, filename, makeText, type, successMessage) {
    if (!trip) {
      toast("That trip no longer exists, so nothing was exported. The latest data is shown.", true);
      render();
      return false;
    }
    exportFile(filename, makeText(trip), type, successMessage);
    return true;
  }
  /* A maximum-size state exports far past the 8 MB import cap; warn before
     writing a backup this app itself would refuse to import back. */
  function exportBackup() {
    var info = Core.backupExportInfo(state);
    var doExport = function () {
      exportFile("travelforge-backup.json", info.text, "application/json",
        "Backup exported. Keep it somewhere private.");
    };
    if (info.importable) { doExport(); return; }
    openModal({
      title: "This backup is too large to import back",
      body: h("p", { text: "This backup is about " +
        (info.bytes / (1024 * 1024)).toFixed(1) + " MB, over the 8 MB import " +
        "limit, so TravelForge would refuse to import it back. Export anyway " +
        "for safekeeping, or cancel and delete old trips first so the backup " +
        "stays importable." }),
      actions: [
        { label: "Cancel", cls: "secondary-button" },
        { label: "Export anyway", cls: "danger-button", onClick: doExport }
      ]
    });
  }

  /* ---------- Navigation: view stack, browser/Android back, Escape ---------- */
  function navigate(next, replace) {
    backDuplicateSkip = 0;
    view = next;
    var snapshot = { tf: true, view: view };
    try {
      if (replace) history.replaceState(snapshot, "");
      else { history.pushState(snapshot, ""); historyDepth += 1; }
    } catch (e) { /* history unavailable in some embedded shells */ }
    render();
  }
  function settingsDirty() {
    var c = document.getElementById("home-currency");
    if (!c) return false;
    var card = c.closest ? c.closest(".card") : null;
    var m = card ? card.querySelector('input[type="checkbox"]') : null;
    return c.value.toUpperCase() !== String(state.settings.homeCurrency).toUpperCase() ||
      !!(m && m.checked !== !!state.settings.reduceMotion);
  }
  var settingsBackBypass = false;
  /* Closing a modal/drawer/settings prompt via Back re-pushes the current
     view (the pop already moved to the previous entry), leaving a same-view
     duplicate on top of the original entry. Without this, the next Back
     press lands on that original entry, re-renders the same view, and
     appears to do nothing. Armed when such a duplicate is created (or
     landed on via Forward/Back), the next Back skips the same-view entry
     automatically; landing on a different view disarms it. */
  var backDuplicateSkip = 0;
  function sameView(a, b) {
    return !!a && !!b && a.name === b.name &&
      (a.tripId || null) === (b.tripId || null) && (a.tab || null) === (b.tab || null);
  }
  function goBack(force) {
    if (modalStack.length) { requestCloseModal(); return; }
    var backdrop = $("drawer-backdrop");
    if (backdrop && !backdrop.hidden) { closeDrawer(); return; }
    if (!force && settingsDirty() && window.__arjShowDiscard) {
      window.__arjShowDiscard(function () { goBack(true); });
      return;
    }
    if (historyDepth > 0) {
      /* The user already confirmed discarding (force): the resulting
         popstate must not ask again while the dirty form is still in the
         DOM — that was the double Discard dialog. */
      if (force) settingsBackBypass = true;
      history.back(); return;
    }
    if (view.name !== "dashboard") navigate({ name: "dashboard", tripId: null, tab: "Overview" }, true);
    else if (window.__arjRequestExit) window.__arjRequestExit();
  }
  window.addEventListener("popstate", function (event) {
    if (historyDepth > 0) historyDepth -= 1;
    if (modalStack.length) {
      /* Back while a dialog is open closes the dialog instead of leaving the view. */
      history.pushState({ tf: true, view: view, backDup: true }, "");
      historyDepth += 1;
      backDuplicateSkip = 1;
      requestCloseModal();
      return;
    }
    var drawerBackdrop = $("drawer-backdrop");
    if (drawerBackdrop && !drawerBackdrop.hidden) {
      history.pushState({ tf: true, view: view, backDup: true }, "");
      historyDepth += 1;
      backDuplicateSkip = 1;
      closeDrawer();
      return;
    }
    if (settingsDirty() && !settingsBackBypass && window.__arjShowDiscard) {
      history.pushState({ tf: true, view: view, backDup: true }, "");
      historyDepth += 1;
      backDuplicateSkip = 1;
      window.__arjShowDiscard(function () {
        settingsBackBypass = true;
        history.back();
      });
      return;
    }
    if (backDuplicateSkip && historyDepth > 0 && event.state && event.state.tf &&
        sameView(event.state.view, view)) {
      /* This Back landed on the original entry for the view already shown
         (the duplicate created when Back closed the modal is on top of
         it): skip it in the same press instead of requiring an extra one.
         The depth guard keeps a same-view root entry from being skipped
         straight out of the app. settingsBackBypass stays set for the
         landing popstate so a confirmed settings discard is not asked again. */
      backDuplicateSkip = 0;
      try { history.back(); return; } catch (e) { /* fall through to render */ }
    }
    settingsBackBypass = false;
    /* Landing on a marked duplicate (for example Back from a view reached
       after it) re-arms the skip for the same-view entry beneath it;
       landing anywhere else disarms it. */
    backDuplicateSkip = event.state && event.state.backDup ? 1 : 0;
    if (event.state && event.state.tf) { view = event.state.view; render(); }
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      if (modalStack.length) requestCloseModal();
      else closeDrawer();
    } else if (event.key === "Tab") {
      trapModalTab(event);
    }
  });
  /* Regular modals are aria-modal: Tab must cycle inside the top dialog
     instead of escaping to the page behind it. Only the wrap points (and
     focus already outside) are intercepted, so natural tab order, Escape,
     close buttons, and focus restore on close are unchanged. */
  function trapModalTab(event) {
    if (!modalStack.length) return false;
    var backdrop = modalStack[modalStack.length - 1].backdrop;
    var focusable = Array.prototype.slice.call(backdrop.querySelectorAll(
      'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),' +
      'select:not([disabled]),textarea:not([disabled]),summary,' +
      '[tabindex]:not([tabindex="-1"])')).filter(function (el) {
        return !el.disabled &&
          (!el.getClientRects || el.getClientRects().length > 0);
      });
    if (!focusable.length) { event.preventDefault(); return true; }
    var idx = focusable.indexOf(document.activeElement);
    if (event.shiftKey && idx <= 0) {
      event.preventDefault();
      focusable[focusable.length - 1].focus();
      return true;
    }
    if (!event.shiftKey && (idx < 0 || idx === focusable.length - 1)) {
      event.preventDefault();
      focusable[0].focus();
      return true;
    }
    return false;
  }
  function hookNativeBack() {
    try {
      var cap = window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.App && cap.Plugins.App.addListener) {
        cap.Plugins.App.addListener("backButton", function () { goBack(); });
        cap.Plugins.App.addListener("pause", function () { flushSave(); });
      }
    } catch (e) { /* not running in the Android shell */ }
  }

  /* ---------- Modal forms with unsaved-change protection ---------- */
  function openModal(options) {
    var backdrop = h("div", { class: "modal-backdrop" });
    var modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": options.title });
    var entry = { backdrop: backdrop, dirty: false, options: options, previouslyFocused: document.activeElement };
    var closeBtn = h("button", { type: "button", class: "icon-button", "aria-label": "Close dialog", onclick: function () { requestCloseModal(); } }, ["\u00D7"]);
    modal.appendChild(h("div", { class: "modal-head" }, [h("h2", { text: options.title }), closeBtn]));
    if (options.body) modal.appendChild(options.body);
    var form = null, errorBox = null;
    if (options.fields) {
      form = h("form", { novalidate: "" });
      errorBox = h("div", { class: "form-errors", hidden: "", role: "alert" });
      form.appendChild(errorBox);
      if (options.intro) form.appendChild(h("p", { class: "form-intro", text: options.intro }));
      var advanced = null;
      options.fields.forEach(function (field) {
        if (field.advanced && !advanced) {
          advanced = h("details", { class: "advanced" }, [
            h("summary", { text: options.advancedLabel || "More options (optional)" })
          ]);
          /* When editing, values may already be set: open the section so nothing is hidden. */
          if (options.advancedOpen) advanced.open = true;
          form.appendChild(advanced);
        }
        (field.advanced ? advanced : form).appendChild(fieldEl(field, options.values || {}));
      });
      var actions = h("div", { class: "form-actions" }, [
        button("Cancel", "secondary-button", function () { requestCloseModal(); }),
        h("button", { type: "submit", class: "primary-button" }, [options.submitLabel || "Save"])
      ]);
      form.appendChild(actions);
      form.addEventListener("input", function () { entry.dirty = true; });
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var values = {};
        options.fields.forEach(function (field) {
          var input = form.elements[field.name];
          values[field.name] = field.type === "checkbox" ? input.checked : input.value;
        });
        var errors = options.validate ? options.validate(values) : [];
        if (errors.length) {
          errorBox.hidden = false;
          errorBox.textContent = "";
          errors.forEach(function (e) { errorBox.appendChild(h("div", { text: e })); });
          errorBox.scrollIntoView({ block: "nearest" });
          return;
        }
        entry.dirty = false;
        closeModal(entry);
        options.onSubmit(values);
      });
      modal.appendChild(form);
    } else if (options.actions) {
      var row = h("div", { class: "form-actions" });
      options.actions.forEach(function (a) {
        row.appendChild(button(a.label, a.cls || "secondary-button", function () {
          entry.dirty = false;
          closeModal(entry);
          if (a.onClick) a.onClick();
        }));
      });
      modal.appendChild(row);
    }
    backdrop.addEventListener("mousedown", function (event) {
      if (event.target === backdrop) requestCloseModal();
    });
    backdrop.appendChild(modal);
    $("modal-root").appendChild(backdrop);
    modalStack.push(entry);
    /* Focus the first field, or the safe (first) action in a confirmation dialog. */
    var first = modal.querySelector("form input,form select,form textarea") ||
      modal.querySelector(".form-actions button");
    if (first) first.focus();
    return entry;
  }
  function fieldEl(field, values) {
    var id = "field-" + field.name;
    var wrap = h("div", { class: "field" });
    if (field.type === "checkbox") {
      var cb = h("input", { type: "checkbox", id: id, name: field.name });
      cb.checked = !!values[field.name];
      wrap.appendChild(h("label", { class: "check-line", for: id }, [cb, field.label]));
      return wrap;
    }
    var label = h("label", { for: id }, [field.label]);
    if (field.required) {
      label.appendChild(h("span", { class: "req", "aria-hidden": "true", text: " *" }));
    }
    wrap.appendChild(label);
    var input;
    if (field.type === "select") {
      input = h("select", { id: id, name: field.name });
      (field.options || []).forEach(function (opt) {
        var o = h("option", { value: opt, text: opt });
        if (String(values[field.name] || "") === opt) o.selected = true;
        input.appendChild(o);
      });
    } else if (field.type === "textarea") {
      input = h("textarea", { id: id, name: field.name, maxlength: field.maxlength || 4000,
        placeholder: field.placeholder || "", "aria-required": field.required ? "true" : null });
      input.value = values[field.name] || "";
    } else {
      input = h("input", { type: field.type || "text", id: id, name: field.name,
        maxlength: field.maxlength || 200, placeholder: field.placeholder || "",
        step: field.step || null, min: field.min !== undefined ? field.min : null,
        inputmode: field.inputmode || null, autocomplete: "off",
        "aria-required": field.required ? "true" : null });
      input.value = values[field.name] !== undefined && values[field.name] !== null ? values[field.name] : "";
    }
    wrap.appendChild(input);
    if (field.hint) wrap.appendChild(h("div", { class: "hint", text: field.hint }));
    return wrap;
  }
  function closeModal(entry) {
    var idx = modalStack.indexOf(entry);
    if (idx >= 0) modalStack.splice(idx, 1);
    entry.backdrop.remove();
    if (entry.previouslyFocused && entry.previouslyFocused.focus) entry.previouslyFocused.focus();
  }
  function requestCloseModal() {
    var entry = modalStack[modalStack.length - 1];
    if (!entry) return;
    if (!entry.dirty) { closeModal(entry); return; }
    openModal({
      title: "Discard unsaved changes?",
      body: h("p", { text: "This form has unsaved changes. Discard them, or keep editing?" }),
      actions: [
        { label: "Keep editing", cls: "secondary-button" },
        { label: "Discard changes", cls: "danger-button", onClick: function () { closeModal(entry); } }
      ]
    });
  }
  function confirmDialog(title, message, confirmLabel, onConfirm) {
    openModal({
      title: title,
      body: h("p", { text: message }),
      actions: [
        { label: "Cancel", cls: "secondary-button" },
        { label: confirmLabel, cls: "danger-button", onClick: onConfirm }
      ]
    });
  }

  /* ---------- Shared rendering ---------- */
  function unsavedBanner() {
    if (!unsavedWarning) return null;
    var banner = h("div", { class: "notice danger", role: "alert" }, [
      h("strong", { text: "Your latest change has not been saved. " }),
      "Storage may be full or unavailable. Retry saving, or export a backup before closing TravelForge.",
      h("div", { class: "toolbar" }, [
        button("Retry saving", "primary-button compact", function () { if (save()) render(); else render(); }),
        button("Export backup", "secondary-button compact", exportBackup)
      ])
    ]);
    return banner;
  }
  function renderNav() {
    var nav = $("main-nav");
    nav.textContent = "";
    NAV.forEach(function (item) {
      var active = view.name === item.name || (view.name === "trip" && item.name === "trips");
      var b = h("button", { type: "button", class: active ? "active" : "", "aria-current": active ? "page" : null,
        onclick: function () { closeDrawer(); navigate({ name: item.name, tripId: null, tab: "Overview" }); } }, [item.label]);
      nav.appendChild(b);
    });
  }
  function setTitle(title, subtitle) {
    $("view-title").textContent = title;
    $("view-subtitle").textContent = subtitle;
    document.title = title + " · TravelForge";
  }
  function render() {
    document.body.classList.toggle("reduce-motion", !!state.settings.reduceMotion);
    /* Back is only shown when it does something: at the Dashboard root it would be a dead control. */
    $("back-button").hidden = view.name === "dashboard" && historyDepth === 0;
    renderNav();
    var main = $("main");
    main.textContent = "";
    var banner = unsavedBanner(); if (banner) main.appendChild(banner);
    if (view.name === "dashboard") renderDashboard(main);
    else if (view.name === "trips") renderTrips(main);
    else if (view.name === "trip") renderTrip(main);
    else if (view.name === "guide") renderGuide(main);
    else if (view.name === "pro") renderPro(main);
    else if (view.name === "data") renderData(main);
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function tripCard(trip) {
    var cd = Core.countdown(trip);
    var pack = Core.packingProgress(trip);
    var card = h("article", { class: "card" });
    card.appendChild(h("span", { class: "badge" + (cd.phase === "active" || cd.phase === "today" ? " red" : ""), text: Core.tripStatus(trip) }));
    card.appendChild(h("span", { class: "badge", text: Core.tripDays(trip) + " days" }));
    card.appendChild(h("h3", { text: trip.title }));
    card.appendChild(h("p", { text: [trip.destination, trip.country].filter(Boolean).join(", ") || "Destination not set" }));
    card.appendChild(h("p", { text: fmtDate(trip.startDate) + " → " + fmtDate(trip.endDate) + " · " + trip.timezone }));
    var cdEl = h("p", { class: "countdown", "data-countdown-trip": trip.id, text: cd.label });
    card.appendChild(cdEl);
    if (pack.total) {
      card.appendChild(h("p", { text: "Packing " + pack.packed + "/" + pack.total + " (" + pack.percent + "%)" }));
      card.appendChild(progressBar(pack.percent, false));
    }
    card.appendChild(h("div", { class: "toolbar" }, [
      button("Open trip", "primary-button compact", function () { navigate({ name: "trip", tripId: trip.id, tab: "Overview" }); })
    ]));
    return card;
  }
  function progressBar(percent, over) {
    var bar = h("div", { class: "progress" + (over ? " over" : ""), role: "progressbar",
      "aria-valuenow": Math.min(100, Math.round(percent)), "aria-valuemin": "0", "aria-valuemax": "100" });
    var fill = h("div");
    fill.style.width = Math.min(100, Math.max(0, percent)) + "%";
    bar.appendChild(fill);
    return bar;
  }
  function emptyState(title, message, actionLabel, onAction, secondaryLabel, onSecondary) {
    var box = h("div", { class: "empty" }, [h("h3", { text: title }), h("p", { text: message })]);
    var row = h("div", { class: "toolbar centered" });
    if (actionLabel) row.appendChild(button(actionLabel, "primary-button", onAction));
    if (secondaryLabel) row.appendChild(button(secondaryLabel, "secondary-button", onSecondary));
    if (row.children.length) box.appendChild(row);
    return box;
  }
  /* First run: the seeded sample is the only trip and the welcome has not been dismissed. */
  function isFirstRun() {
    return !!state.settings.seeded && state.trips.length === 1 && state.trips[0].id === "trip-sample";
  }
  /* Re-render after a checkbox toggle without losing keyboard focus. */
  function renderKeepingFocus(ariaLabel) {
    /* render() scrolls to the top for navigation; a checkbox toggle is not
       navigation, so keep the reader where they were. */
    var scrollY = window.scrollY || 0;
    render();
    var again = null;
    document.querySelectorAll("[aria-label]").forEach(function (el) {
      if (!again && el.getAttribute("aria-label") === ariaLabel) again = el;
    });
    if (again) again.focus({ preventScroll: true });
    window.scrollTo(0, scrollY);
  }

  function renderDashboard(main) {
    setTitle("Dashboard", "Your journeys at a glance");
    if (isFirstRun()) {
      var sample = state.trips[0];
      var welcome = h("section", { class: "welcome", "aria-label": "Getting started" });
      welcome.appendChild(h("div", { class: "eyebrow", text: "Welcome to TravelForge" }));
      welcome.appendChild(h("h2", { text: "Plan your first trip in three steps." }));
      var steps = h("ol", { class: "steps" }, [
        h("li", { text: "Create a trip — only a title is required; dates and budget can come later." }),
        h("li", { text: "Add itinerary items and bookings with their confirmation codes." }),
        h("li", { text: "Track expenses and packing, then export a backup before you travel." })
      ]);
      welcome.appendChild(steps);
      welcome.appendChild(h("p", { text: "A sample trip (\u201CSample: Lisbon long weekend\u201D) is included so you can explore first. Edit it or delete it freely; everything stays on this device." }));
      welcome.appendChild(h("div", { class: "toolbar" }, [
        button("Create your first trip", "primary-button", function () { openTripForm(null); }),
        button("Explore the sample trip", "secondary-button", function () {
          navigate({ name: "trip", tripId: sample.id, tab: "Overview" });
        }),
        button("Read the guide", "text-button", function () {
          navigate({ name: "guide", tripId: null, tab: "Overview" });
        }),
        button("Hide this welcome", "text-button", function () {
          state.settings.seeded = false; save(); render();
        })
      ]));
      main.appendChild(welcome);
    }
    var hero = h("section", { class: "hero" });
    hero.appendChild(h("div", { class: "eyebrow", text: "TravelForge \u00B7 FORGE" }));
    hero.appendChild(h("h2", { text: "Every journey, on one route." }));
    hero.appendChild(h("p", { text: "Itinerary, bookings, documents, expenses, packing, places, and offline notes \u2014 stored privately on this device, ready without a connection." }));
    var art = h("div", { class: "route-art", "aria-hidden": "true" });
    art.innerHTML = '<svg viewBox="0 0 360 150" width="100%"><path d="M12 128 C 90 40, 180 150, 252 78 S 330 30, 348 44" fill="none" stroke="#d4af37" stroke-width="3.5" stroke-linecap="round"/><circle cx="12" cy="128" r="8" fill="#d90429" stroke="#d4af37" stroke-width="3"/><circle cx="180" cy="112" r="7" fill="#0b0b0f" stroke="#d4af37" stroke-width="3"/><g class="needle"><polygon points="300,18 312,62 300,54 288,62" fill="#d90429"/><polygon points="300,106 312,62 300,70 288,62" fill="#d4af37"/></g><circle cx="300" cy="62" r="46" fill="none" stroke="#d4af37" stroke-width="4"/><circle cx="300" cy="62" r="7" fill="#d4af37"/></svg>';
    hero.appendChild(art);
    main.appendChild(hero);

    if (!state.trips.length) {
      main.appendChild(emptyState("No trips yet",
        "Create your first trip \u2014 only a title is required \u2014 or load the sample trip to explore how TravelForge works.",
        "Create your first trip", function () { openTripForm(null); },
        "Load sample trip", loadSample));
      return;
    }
    var upcoming = Core.searchTrips(state, "", "Upcoming");
    var active = Core.searchTrips(state, "", "Active");
    var next = active[0] || upcoming[0] || null;
    var stats = h("div", { class: "stats" });
    var nextPack = next ? Core.packingProgress(next) : null;
    var nextSummary = next ? Core.expenseSummary(next) : null;
    [
      [String(state.trips.length), state.trips.length === 1 ? "Trip" : "Trips"],
      [next ? Core.countdown(next).label : "\u2014", next ? "Next: " + next.title : "No upcoming trip",
        next ? next.id : null],
      [nextPack && nextPack.total ? nextPack.packed + "/" + nextPack.total : "\u2014",
        next ? "Packed for " + next.title : "Packing"],
      [nextSummary && nextSummary.budget > 0
          ? Core.formatMoney(nextSummary.remaining, nextSummary.budgetCurrency) : "\u2014",
        next && nextSummary.budget > 0 ? "Budget remaining" : "Budget (set one in Edit trip)"]
    ].forEach(function (pair) {
      stats.appendChild(h("div", { class: "card" }, [
        h("div", { class: "stat-num", text: pair[0],
          "data-countdown-trip": pair[2] || null }), h("p", { text: pair[1] })]));
    });
    main.appendChild(stats);

    if (next) {
      var tnNext = Core.todayAndNext(next);
      if (tnNext.nextItem) {
        var ev = tnNext.nextItem;
        main.appendChild(h("div", { class: "card" }, [
          h("h3", { text: ev.date === tnNext.today ? "Today / next event" : "Next event" }),
          h("p", { text: ev.title + " \u00B7 " + fmtDate(ev.date) +
            (ev.time ? " " + ev.time : "") + (ev.location ? " \u00B7 " + ev.location : "") +
            " (" + next.title + ", " + next.timezone + ")" })
        ]));
      }
    }
    main.appendChild(h("h2", { text: "Coming up" }));
    var list = (active.concat(upcoming)).slice(0, 6);
    if (!list.length) {
      main.appendChild(emptyState("Nothing coming up",
        "All of your trips are in the past or archived. Create a new trip, or review past trips in the Trips view.",
        "New trip", function () { openTripForm(null); },
        "View all trips", function () { navigate({ name: "trips", tripId: null, tab: "Overview" }); }));
    }
    var grid = h("div", { class: "grid" });
    list.forEach(function (trip) { grid.appendChild(tripCard(trip)); });
    main.appendChild(grid);
  }

  function renderTrips(main) {
    setTitle("Trips", "Plan and open your trips");
    var toolbar = h("div", { class: "toolbar" });
    var search = h("input", { type: "search", class: "search-box", placeholder: "Search trips, places, confirmations…",
      "aria-label": "Search trips", value: tripQuery });
    var composing = false;
    search.addEventListener("compositionstart", function () { composing = true; });
    search.addEventListener("compositionend", function () {
      composing = false;
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    search.addEventListener("input", function (event) {
      /* Re-rendering mid-composition destroys IME candidates (CJK etc.). */
      if (composing || event.isComposing) return;
      tripQuery = search.value;
      var pos = search.selectionStart;
      render();
      var again = $("trip-search");
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    search.id = "trip-search";
    var filter = h("select", { class: "select-box", "aria-label": "Filter by status" });
    [["All", "All statuses"], ["Upcoming", "Upcoming"], ["Active", "Active now"],
     ["Past", "Past"], ["Archived", "Archived"]].forEach(function (pair) {
      var s = pair[0];
      var o = h("option", { value: s, text: pair[1] });
      if (s === tripFilter) o.selected = true;
      filter.appendChild(o);
    });
    filter.addEventListener("change", function () { tripFilter = filter.value; render(); });
    toolbar.appendChild(search);
    toolbar.appendChild(filter);
    toolbar.appendChild(h("span", { class: "spacer" }));
    toolbar.appendChild(button("New trip", "primary-button", function () { openTripForm(null); }));
    main.appendChild(toolbar);
    var results = Core.searchTrips(state, tripQuery, tripFilter);
    main.appendChild(h("p", { text: results.length + (results.length === 1 ? " trip" : " trips") + " shown" }));
    if (!results.length) {
      if (!state.trips.length) {
        main.appendChild(emptyState("No trips yet",
          "Create your first trip \u2014 only a title is required \u2014 or load the sample trip to explore.",
          "Create your first trip", function () { openTripForm(null); },
          "Load sample trip", loadSample));
      } else {
        main.appendChild(emptyState("No trips match",
          "No trip matches the current search and filter. Clear them to see every trip again.",
          "Clear search and filters", function () { tripQuery = ""; tripFilter = "All"; render(); },
          "New trip", function () { openTripForm(null); }));
      }
      return;
    }
    var grid = h("div", { class: "grid" });
    results.forEach(function (trip) { grid.appendChild(tripCard(trip)); });
    main.appendChild(grid);
  }

  /* ---------- Trip detail ---------- */
  function renderTrip(main) {
    var trip = tripById(view.tripId);
    if (!trip) { navigate({ name: "trips", tripId: null, tab: "Overview" }, true); return; }
    setTitle(trip.title, [trip.destination, trip.country].filter(Boolean).join(", ") || "Trip");
    var cd = Core.countdown(trip);
    var head = h("section", { class: "hero" });
    head.appendChild(h("span", { class: "badge red", text: Core.tripStatus(trip) }));
    head.appendChild(h("span", { class: "badge", text: Core.tripDays(trip) + " days" }));
    head.appendChild(h("h2", { text: trip.title }));
    head.appendChild(h("p", { text: fmtDate(trip.startDate) + " → " + fmtDate(trip.endDate) + " · " + trip.timezone }));
    head.appendChild(h("p", { class: "countdown", "data-countdown-trip": trip.id, text: cd.label }));
    if (trip.travelers.length) head.appendChild(h("p", { text: "Travelers: " + trip.travelers.join(", ") }));
    var actions = h("div", { class: "toolbar" }, [
      button("Edit trip", "primary-button compact", function () { openTripForm(trip); }),
      button(trip.archived ? "Restore trip" : "Archive trip", "secondary-button compact", function () {
        trip.archived = !trip.archived; trip.updatedAt = Date.now(); save(); render();
        toast(trip.archived ? "Trip archived." : "Trip restored from archive.");
      }),
      button("Print summary", "secondary-button compact", function () { printTrip(trip); }),
      button("Delete trip", "danger-button compact", function () {
        var epochAtOpen = stateEpoch;
        confirmDialog("Delete this trip?", "“" + trip.title + "” and all of its itinerary, bookings, expenses, and notes will be deleted from this device. You can undo this from the message after deletion or in Data & settings.", "Delete trip", function () {
          if (staleEpoch(epochAtOpen, "deletion")) return;
          withUndoOrConfirm("trip \u201C" + trip.title + "\u201D before deletion", epochAtOpen, function (hasUndo) {
            var previousTrips = state.trips;
            state.trips = state.trips.filter(function (t) { return t.id !== trip.id; });
            if (!save()) {
              if (!saveConflict) { state.trips = previousTrips; render(); }
              return;
            }
            if (hasUndo) toast("Trip deleted.", false, "Undo", restoreUndo);
            else toast("Trip deleted (no undo snapshot could be kept).");
            navigate({ name: "trips", tripId: null, tab: "Overview" }, true);
          });
        });
      })
    ]);
    head.appendChild(actions);
    main.appendChild(head);

    var tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Trip sections" });
    var tabCounts = { Itinerary: trip.itinerary.length, Bookings: trip.bookings.length,
      Documents: trip.documents.length, Expenses: trip.expenses.length,
      Packing: trip.packing.length, Places: trip.places.length, Notes: trip.notesList.length };
    TABS.forEach(function (tab) {
      var label = tabCounts[tab] ? tab + " (" + tabCounts[tab] + ")" : tab;
      tabs.appendChild(h("button", { type: "button", role: "tab", class: view.tab === tab ? "active" : "",
        "aria-selected": view.tab === tab ? "true" : "false", "aria-label": tab,
        onclick: function () { navigate({ name: "trip", tripId: trip.id, tab: tab }); } }, [label]));
    });
    main.appendChild(tabs);

    if (view.tab === "Overview") renderOverview(main, trip);
    else if (view.tab === "Itinerary") renderItinerary(main, trip);
    else if (view.tab === "Bookings") renderBookings(main, trip);
    else if (view.tab === "Documents") renderDocuments(main, trip);
    else if (view.tab === "Expenses") renderExpenses(main, trip);
    else if (view.tab === "Packing") renderPacking(main, trip);
    else if (view.tab === "Places") renderPlaces(main, trip);
    else if (view.tab === "Notes") renderNotes(main, trip);
  }

  function renderOverview(main, trip) {
    var summary = Core.expenseSummary(trip);
    var pack = Core.packingProgress(trip);
    var warnings = Core.documentWarnings(trip);
    Core.itineraryWarnings(trip).forEach(function (w) {
      main.appendChild(h("div", { class: "notice", role: "alert",
        text: w.message + (w.date ? " (" + fmtDate(w.date) + ")." : ".") }));
    });
    warnings.forEach(function (w) { main.appendChild(h("div", { class: "notice", role: "alert", text: w.message })); });
    if (pack.essentialMissing) {
      main.appendChild(h("div", { class: "notice", text: pack.essentialMissing + " essential packing item(s) are not packed yet." }));
    }
    if (!trip.itinerary.length && !trip.bookings.length && !trip.packing.length) {
      var start = h("div", { class: "card start-card" }, [
        h("h3", { text: "Start planning this trip" }),
        h("p", { text: "Three useful first steps. You can do them in any order, and everything can be edited later." })
      ]);
      start.appendChild(h("div", { class: "toolbar" }, [
        button("1. Add itinerary item", "primary-button compact", function () {
          navigate({ name: "trip", tripId: trip.id, tab: "Itinerary" });
        }),
        button("2. Add booking", "secondary-button compact", function () {
          navigate({ name: "trip", tripId: trip.id, tab: "Bookings" });
        }),
        button("3. Start packing list", "secondary-button compact", function () {
          navigate({ name: "trip", tripId: trip.id, tab: "Packing" });
        })
      ]));
      main.appendChild(start);
    }
    var stats = h("div", { class: "stats" });
    [
      [Core.countdown(trip).label, "Countdown (" + trip.timezone + ")", trip.id],
      [String(trip.itinerary.length), "Itinerary items"],
      [String(trip.bookings.length), "Bookings"],
      [pack.total ? pack.percent + "%" : "—", "Packing progress"],
      [Core.formatMoney(summary.converted, summary.budgetCurrency), "Spent (converted)"],
      [summary.budget > 0 ? Core.formatMoney(summary.remaining, summary.budgetCurrency) : "No budget", "Budget remaining"]
    ].forEach(function (pair) {
      stats.appendChild(h("div", { class: "card" }, [
        h("div", { class: "stat-num", text: pair[0],
          "data-countdown-trip": pair[2] || null }), h("p", { text: pair[1] })]));
    });
    main.appendChild(stats);
    if (summary.budget > 0) {
      var card = h("div", { class: "card" }, [
        h("h3", { text: "Budget" }),
        h("p", { text: Core.formatMoney(summary.converted, summary.budgetCurrency) + " of " +
          Core.formatMoney(summary.budget, summary.budgetCurrency) + " (" + summary.percentUsed + "%)" })
      ]);
      card.appendChild(progressBar(summary.percentUsed, summary.overBudget));
      if (summary.unconvertedCurrencies.length) {
        card.appendChild(h("p", { text: "Not converted (add exchange rates in Edit trip): " + summary.unconvertedCurrencies.join(", ") }));
      }
      main.appendChild(card);
    }
    if (trip.notes) main.appendChild(h("div", { class: "card" }, [h("h3", { text: "Trip notes" }), h("p", { text: trip.notes })]));
    var tn = Core.todayAndNext(trip);
    if (tn.todayItems.length) {
      main.appendChild(h("h2", { text: "Today at the destination (" + fmtDate(tn.today) + ")" }));
      tn.todayItems.forEach(function (item) {
        main.appendChild(h("div", { class: "item-row" + (item.done ? " done" : "") },
          [h("div", { class: "grow" }, [
            h("h4", { text: item.title }),
            h("p", { text: [item.time ? item.time + (item.endTime ? "–" + item.endTime : "") : "All day",
              item.location].filter(Boolean).join(" · ") })
          ])]));
      });
    }
    var nextItems = tn.next;
    main.appendChild(h("h2", { text: "Next on the route" }));
    if (!nextItems.length) {
      main.appendChild(emptyState(trip.itinerary.length ? "Nothing upcoming" : "No itinerary items yet",
        trip.itinerary.length
          ? "Every itinerary item is in the past or marked done. Add more items to keep planning."
          : "Add flights, sights, meals, and activities to build the day-by-day route.",
        "Go to Itinerary", function () { navigate({ name: "trip", tripId: trip.id, tab: "Itinerary" }); }));
    }
    nextItems.forEach(function (item) {
      main.appendChild(h("div", { class: "item-row" }, [h("div", { class: "grow" }, [
        h("h4", { text: item.title }),
        h("p", { text: fmtDate(item.date) + (item.time ? " · " + item.time : "") + (item.location ? " · " + item.location : "") })
      ])]));
    });
  }

  /* Generic list CRUD */
  function listSection(main, trip, config) {
    var items = config.items(trip);
    if (!items.length) {
      /* One clear primary action in the empty state; no duplicate toolbar button. */
      main.appendChild(emptyState(config.emptyTitle, config.emptyMessage, config.addLabel,
        function () { openItemForm(trip, config, null); },
        config.emptySecondaryLabel, config.emptySecondaryAction));
      return;
    }
    var toolbar = h("div", { class: "toolbar" }, [
      h("span", { class: "spacer" }),
      button(config.addLabel, "primary-button", function () { openItemForm(trip, config, null); })
    ]);
    if (config.extraToolbar) config.extraToolbar(toolbar);
    main.appendChild(toolbar);
    items.forEach(function (item) { main.appendChild(config.row(trip, item)); });
  }
  function rowActions(trip, config, item) {
    return h("div", { class: "row-actions" }, [
      h("button", { type: "button", class: "small-button", onclick: function () { openItemForm(trip, config, item); } }, ["Edit"]),
      h("button", { type: "button", class: "small-button danger", onclick: function () {
        var name = item.title || item.name || item.description || item.provider || "this item";
        var epochAtOpen = stateEpoch;
        confirmDialog("Delete \u201C" + name + "\u201D?",
          "\u201C" + name + "\u201D will be removed from the trip. You can undo this from the message after deletion.", "Delete", function () {
          if (staleEpoch(epochAtOpen, "deletion")) return;
          withUndoOrConfirm("\u201C" + name + "\u201D before deletion", epochAtOpen, function (hasUndo) {
            var previousItems = trip[config.key], previousUpdatedAt = trip.updatedAt;
            trip[config.key] = trip[config.key].filter(function (x) { return x.id !== item.id; });
            trip.updatedAt = Date.now();
            if (!save()) {
              if (!saveConflict) {
                trip[config.key] = previousItems; trip.updatedAt = previousUpdatedAt; render();
              }
              return;
            }
            render();
            if (hasUndo) toast("Item deleted.", false, "Undo", restoreUndo);
            else toast("Item deleted (no undo snapshot could be kept).");
          });
        });
      } }, ["Delete"])
    ]);
  }
  function openItemForm(trip, config, item) {
    var epochAtOpen = stateEpoch;
    openModal({
      title: (item ? "Edit " : "Add ") + config.singular,
      intro: item ? null : config.intro,
      fields: config.fields,
      values: item ? Object.assign({}, item, {
        splitAmong: Array.isArray(item.splitAmong) ? item.splitAmong.join(", ") : item.splitAmong
      }) : config.defaults(trip),
      submitLabel: item ? "Save changes" : "Add",
      validate: function (v) {
        var errors = config.validate ? config.validate(v) : [];
        if (!item && trip[config.key].length >= Core.LIMITS.itemsPerList) {
          errors.push("This list already has the maximum of " + Core.LIMITS.itemsPerList +
            " items. Delete old items before adding more, so nothing is silently lost on reload.");
        }
        return errors;
      },
      onSubmit: function (values) {
        if (staleEpoch(epochAtOpen, "change")) return;
        /* Only OTHER trips' ids are "seen": pre-seeding this trip's own
           sibling ids made sanitizeTrip regenerate every sibling id on each
           item edit, silently dropping per-item Reveal state keyed by id. */
        var seen = Object.create(null);
        state.trips.forEach(function (t) {
          if (t.id === trip.id) return;
          seen[t.id] = true;
          ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"].forEach(function (k) {
            t[k].forEach(function (x) { seen[x.id] = true; });
          });
        });
        var rawTrip = JSON.parse(JSON.stringify(trip));
        var candidate = Object.assign({}, item || {}, config.fromValues(values));
        if (item) {
          rawTrip[config.key] = rawTrip[config.key].map(function (x) { return x.id === item.id ? candidate : x; });
        } else {
          candidate.id = Core.makeId(config.prefix);
          rawTrip[config.key].push(candidate);
        }
        var clean = Core.sanitizeTrip(rawTrip, seen);
        clean.updatedAt = Date.now();
        if (!replaceTripById(clean)) {
          render();
          toast("This trip no longer exists (it may have been deleted in another tab), " +
            "so this change was NOT saved.", true);
          return;
        }
        save(); render();
        toast(item ? "Changes saved." : config.singular + " added.");
      }
    });
  }
  function required(label) {
    return function (v) { return Core.str(v, 200) ? [] : [label + " is required."]; };
  }

  function renderItinerary(main, trip) {
    var config = {
      key: "itinerary", singular: "itinerary item", prefix: "it", addLabel: "Add itinerary item",
      emptyTitle: "No itinerary yet", emptyMessage: "Add flights, sights, meals, and activities to build the day-by-day route.",
      intro: "Only the title is required. Add a date and time when you know them.",
      fields: [
        { name: "title", label: "Title", maxlength: 160, required: true, placeholder: "For example: Flight to Lisbon" },
        { name: "type", label: "Type", type: "select", options: Core.ITINERARY_TYPES },
        { name: "date", label: "Date", type: "date" },
        { name: "time", label: "Start time", type: "time" },
        { name: "endTime", label: "End time", type: "time", hint: "An end time at or before the start time means the item runs overnight into the next day (for example a red-eye flight)." },
        { name: "location", label: "Location", maxlength: 160 },
        { name: "notes", label: "Notes", type: "textarea" },
        { name: "done", label: "Done", type: "checkbox" }
      ],
      defaults: function (t) { return { date: t.startDate, type: "Sight" }; },
      validate: function (v) {
        var e = required("Title")(v.title);
        if (v.date && !Core.isValidDate(v.date)) e.push("Date is not a real calendar date.");
        if (v.endTime && !v.time) e.push("Add a start time, or clear the end time.");
        return e;
      },
      fromValues: function (v) { return v; },
      items: function (t) { return Core.sortedItinerary(t); },
      row: function () { return h("div"); }
    };
    if (trip.itinerary.length) {
      var toolbar = h("div", { class: "toolbar" }, [
        h("span", { class: "spacer" }),
        button("Export calendar (.ics)", "secondary-button compact", function () {
          exportFile("travelforge-itinerary.ics", Core.itineraryIcs(trip), "text/calendar", "Calendar file exported.");
        }),
        button("Add itinerary item", "primary-button", function () { openItemForm(trip, config, null); })
      ]);
      main.appendChild(toolbar);
    }
    Core.itineraryWarnings(trip).forEach(function (w) {
      main.appendChild(h("div", { class: "notice", role: "alert",
        text: w.message + (w.date ? " (" + fmtDate(w.date) + ")." : ".") }));
    });
    if (!trip.itinerary.length) {
      main.appendChild(emptyState(config.emptyTitle, config.emptyMessage, config.addLabel, function () { openItemForm(trip, config, null); }));
      return;
    }
    var timeline = h("div", { class: "timeline" });
    Core.itineraryByDay(trip).forEach(function (group) {
      timeline.appendChild(h("div", { class: "day-head", text: group.date === "No date" ? "No date" : fmtDate(group.date) }));
      group.items.forEach(function (item) {
        var check = h("input", { type: "checkbox", "aria-label": "Mark done: " + item.title });
        check.checked = item.done;
        check.addEventListener("change", function () {
          item.done = check.checked; trip.updatedAt = Date.now(); scheduleSave();
          renderKeepingFocus("Mark done: " + item.title);
        });
        timeline.appendChild(h("div", { class: "item-row" + (item.done ? " done" : "") }, [
          h("label", { class: "check-line" }, [check]),
          h("div", { class: "grow" }, [
            h("h4", { text: item.title }),
            h("p", { text: [item.type, item.time ? item.time + (item.endTime ? "–" + item.endTime +
              (item.endTime <= item.time ? " (+1 day)" : "") : "") : "", item.location].filter(Boolean).join(" · ") }),
            item.notes ? h("p", { text: item.notes }) : null
          ]),
          rowActions(trip, config, item)
        ]));
      });
    });
    main.appendChild(timeline);
  }

  function renderBookings(main, trip) {
    var config = {
      key: "bookings", singular: "booking", prefix: "bk", addLabel: "Add booking",
      emptyTitle: "No bookings yet", emptyMessage: "Store flights, hotels, trains, and rentals with confirmation codes for offline access.",
      intro: "Only the provider is required. Add the confirmation code so it is available offline.",
      fields: [
        { name: "provider", label: "Provider", maxlength: 160, required: true, placeholder: "Airline, hotel, or rental company" },
        { name: "type", label: "Type", type: "select", options: Core.BOOKING_TYPES },
        { name: "confirmation", label: "Confirmation code", maxlength: 80 },
        { name: "startDate", label: "Start / check-in date", type: "date" },
        { name: "startTime", label: "Start time", type: "time" },
        { name: "endDate", label: "End / check-out date", type: "date" },
        { name: "endTime", label: "End time", type: "time" },
        { name: "location", label: "Location / address", maxlength: 200 },
        { name: "cost", label: "Cost", type: "number", min: "0", step: "0.01", inputmode: "decimal" },
        { name: "currency", label: "Currency (3-letter code)", maxlength: 3, placeholder: "EUR", hint: "For example EUR, USD, or GBP." },
        { name: "link", label: "Secure link (https only)", type: "url", maxlength: 500, placeholder: "https://…" },
        { name: "notes", label: "Notes", type: "textarea" }
      ],
      defaults: function (t) { return { type: "Hotel", startDate: t.startDate, endDate: t.endDate, currency: t.budgetCurrency, cost: "" }; },
      validate: function (v) {
        var e = required("Provider")(v.provider);
        if (v.startDate && v.endDate && Core.daysBetween(v.startDate, v.endDate) < 0) e.push("End date must be on or after start date.");
        if (v.link && !Core.safeUrl(v.link)) e.push("Link must be a valid https URL.");
        if (v.cost !== "" && !(Number(v.cost) >= 0 && Number(v.cost) <= Core.LIMITS.amount)) e.push("Cost must be between 0 and " + Core.LIMITS.amount + ".");
        /* A cost without a valid currency must not silently become USD. */
        if ((v.cost !== "" && Number(v.cost) > 0 || v.currency) &&
            !/^[A-Za-z]{3}$/.test(v.currency || "")) {
          e.push("Currency must be a 3-letter code, for example EUR, when a cost is entered.");
        }
        return e;
      },
      fromValues: function (v) { v.cost = v.cost === "" ? 0 : Number(v.cost); return v; },
      items: function (t) { return t.bookings.slice().sort(function (a, b) { return (a.startDate || "9999").localeCompare(b.startDate || "9999"); }); },
      row: function (t, item) {
        var nights = Core.bookingNights(item);
        var grow = h("div", { class: "grow" }, [
          h("h4", { text: item.provider }),
          h("p", { text: [item.type, item.confirmation ? "Confirmation " + secretText(item.id, item.confirmation) : "",
            item.startDate ? fmtDate(item.startDate) + (item.startTime ? " " + item.startTime : "") : "",
            item.endDate ? "→ " + fmtDate(item.endDate) + (item.endTime ? " " + item.endTime : "") : "",
            nights !== null && nights > 0 ? nights + (nights === 1 ? " night" : " nights") : ""].filter(Boolean).join(" · ") }),
          item.location ? h("p", { text: item.location }) : null,
          item.cost > 0 ? h("p", { text: "Cost: " + Core.formatMoney(item.cost, item.currency) }) : null,
          item.notes ? h("p", { text: item.notes }) : null
        ]);
        if (item.confirmation) grow.appendChild(revealButton(item.id));
        if (item.link) {
          grow.appendChild(h("p", {}, [h("a", { href: item.link, target: "_blank", rel: "noopener noreferrer", text: "Open booking link" })]));
        }
        return h("div", { class: "item-row" }, [grow, rowActions(t, config, item)]);
      }
    };
    listSection(main, trip, config);
  }

  function renderDocuments(main, trip) {
    main.appendChild(h("div", { class: "notice", text: "Documents are metadata only. TravelForge records the name, reference, expiry, and original file name/size; it never uploads or copies your files." }));
    var config = {
      key: "documents", singular: "document", prefix: "doc", addLabel: "Add document",
      emptyTitle: "No documents yet", emptyMessage: "Record passports, visas, tickets, and insurance with expiry dates.",
      intro: "Only the name is required. Add the expiry date to get validity warnings.",
      fields: [
        { name: "name", label: "Name", maxlength: 160, required: true, placeholder: "For example: Passport" },
        { name: "type", label: "Type", type: "select", options: Core.DOCUMENT_TYPES },
        { name: "reference", label: "Reference (optional)", maxlength: 80, hint: "Avoid storing full document numbers unless you need them offline." },
        { name: "expiry", label: "Expiry date", type: "date" },
        { name: "fileName", label: "Original file name (metadata)", maxlength: 200 },
        { name: "fileSize", label: "File size in bytes (metadata)", type: "number", min: "0", step: "1" },
        { name: "notes", label: "Notes", type: "textarea" }
      ],
      defaults: function () { return { type: "Passport", fileSize: "" }; },
      validate: function (v) { return required("Name")(v.name); },
      fromValues: function (v) { v.fileSize = v.fileSize === "" ? 0 : Number(v.fileSize); return v; },
      items: function (t) { return t.documents.slice().sort(function (a, b) { return (a.expiry || "9999").localeCompare(b.expiry || "9999"); }); },
      row: function (t, item) {
        var warn = Core.documentWarnings(t).some(function (w) { return w.id === item.id; });
        return h("div", { class: "item-row" }, [
          h("div", { class: "grow" }, [
            h("h4", { text: item.name }),
            h("p", { text: [item.type, item.reference ? "Reference " + secretText(item.id, item.reference) : "", item.expiry ? "Expires " + fmtDate(item.expiry) : "No expiry recorded",
              item.fileName ? item.fileName + (item.fileSize ? " (" + Math.round(item.fileSize / 1024) + " KB)" : "") : ""].filter(Boolean).join(" · ") }),
            warn ? h("p", { class: "countdown", text: "Check validity for this trip." }) : null,
            item.notes ? h("p", { text: item.notes }) : null,
            item.reference ? revealButton(item.id) : null
          ]),
          rowActions(t, config, item)
        ]);
      }
    };
    listSection(main, trip, config);
  }

  function renderExpenses(main, trip) {
    var summary = Core.expenseSummary(trip);
    var card = h("div", { class: "card" }, [h("h3", { text: "Totals" })]);
    var currencies = Object.keys(summary.byCurrency);
    currencies.forEach(function (cur) {
      card.appendChild(h("p", { text: cur + ": " + Core.formatMoney(summary.byCurrency[cur], cur) }));
    });
    if (summary.budget > 0) {
      card.appendChild(h("p", { text: "Converted total " + Core.formatMoney(summary.converted, summary.budgetCurrency) +
        " of budget " + Core.formatMoney(summary.budget, summary.budgetCurrency) +
        " (" + summary.percentUsed + "% used, " + Core.formatMoney(summary.remaining, summary.budgetCurrency) + " remaining)" }));
      card.appendChild(progressBar(summary.percentUsed, summary.overBudget));
      if (summary.overBudget) card.appendChild(h("p", { class: "countdown", text: "Over budget." }));
    }
    if (summary.unconvertedCurrencies.length) {
      card.appendChild(h("p", { text: "Not converted (add rates in Edit trip): " + summary.unconvertedCurrencies.join(", ") }));
    }
    var catNames = Object.keys(summary.byCategory);
    if (catNames.length) {
      var table = h("table", { "aria-label": "Expenses by category" });
      table.appendChild(h("tr", {}, [h("th", { text: "Category" }), h("th", { text: "Total" })]));
      catNames.sort().forEach(function (cat) {
        var parts = Object.keys(summary.byCategory[cat]).map(function (cur) {
          return Core.formatMoney(summary.byCategory[cat][cur], cur);
        });
        table.appendChild(h("tr", {}, [h("td", { text: cat }), h("td", { text: parts.join(" + ") })]));
      });
      card.appendChild(table);
    }
    if (trip.expenses.length) main.appendChild(card);
    var split = Core.expenseSplit(trip);
    if (trip.expenses.length && split.hasSplit) {
      var splitCard = h("div", { class: "card" }, [
        h("h3", { text: "Split and settlements" }),
        h("p", { text: "Equal split among travelers (or the people named on each expense). " +
          "Positive balance = should receive. Converted with your exchange rates only." })
      ]);
      split.balances.forEach(function (b) {
        splitCard.appendChild(h("p", { text: b.name + ": " + Core.formatMoney(b.balance, split.currency) }));
      });
      if (split.settlements.length) {
        split.settlements.forEach(function (m) {
          splitCard.appendChild(h("p", { text: m.from + " pays " + m.to + " " +
            Core.formatMoney(m.amount, split.currency) }));
        });
      } else if (!split.unassigned.length) {
        splitCard.appendChild(h("p", { text: "Everyone is settled in " + split.currency + "." }));
      }
      if (split.unassigned.length) {
        splitCard.appendChild(h("p", { text: split.unassigned.length +
          " split expense(s) have no \u201cPaid by\u201d, so they are NOT included in " +
          "settlements: " + split.unassigned.map(function (u) {
            return u.description + " (" + Core.formatMoney(u.amount, u.currency) + ")";
          }).join(", ") + ". Add who paid to settle them." }));
      }
      split.foreign.forEach(function (f) {
        splitCard.appendChild(h("p", { text: "In " + f.currency + " (not converted): " +
          f.settlements.map(function (m) {
            return m.from + " pays " + m.to + " " + Core.formatMoney(m.amount, f.currency);
          }).join("; ") }));
      });
      main.appendChild(splitCard);
    }
    var config = {
      key: "expenses", singular: "expense", prefix: "ex", addLabel: "Add expense",
      emptyTitle: "No expenses yet", emptyMessage: "Record spending by category and currency to track the budget.",
      intro: "Description, amount, and currency are required. The date defaults to today at the destination.",
      fields: [
        { name: "description", label: "Description", maxlength: 160, required: true, placeholder: "For example: Rail pass" },
        { name: "category", label: "Category", type: "select", options: Core.CATEGORIES },
        { name: "date", label: "Date", type: "date" },
        { name: "amount", label: "Amount", type: "number", min: "0", step: "0.01", inputmode: "decimal", required: true, placeholder: "0.00" },
        { name: "currency", label: "Currency (3-letter code)", maxlength: 3, required: true, placeholder: "EUR", hint: "For example EUR, USD, or GBP." },
        { name: "paidBy", label: "Paid by", maxlength: 60, hint: "Name of the traveler who paid; used for split settlements." },
        { name: "splitAmong", label: "Split among (comma separated)", maxlength: 500, hint: "Leave empty to split equally among all travelers." },
        { name: "notes", label: "Notes", maxlength: 500 }
      ],
      defaults: function (t) { return { category: "Food", date: Core.todayInTimeZone(t.timezone), currency: t.budgetCurrency, amount: "" }; },
      validate: function (v) {
        var e = required("Description")(v.description);
        if (!(Number(v.amount) >= 0 && Number(v.amount) <= Core.LIMITS.amount) || v.amount === "") e.push("Amount must be between 0 and " + Core.LIMITS.amount + ".");
        if (!/^[A-Za-z]{3}$/.test(v.currency || "")) e.push("Currency must be a 3-letter code, for example EUR.");
        return e;
      },
      fromValues: function (v) {
        v.amount = Number(v.amount); v.currency = v.currency.toUpperCase();
        v.splitAmong = String(v.splitAmong || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
        return v;
      },
      items: function (t) { return t.expenses.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }); },
      row: function (t, item) {
        return h("div", { class: "item-row" }, [
          h("div", { class: "grow" }, [
            h("h4", { text: item.description + " — " + Core.formatMoney(item.amount, item.currency) }),
            h("p", { text: [item.category, item.date ? fmtDate(item.date) : "", item.paidBy ? "Paid by " + item.paidBy : "",
              item.splitAmong && item.splitAmong.length ? "Split: " + item.splitAmong.join(", ") : "", item.notes].filter(Boolean).join(" · ") })
          ]),
          rowActions(t, config, item)
        ]);
      },
      extraToolbar: function (toolbar) {
        toolbar.insertBefore(button("Export CSV", "secondary-button compact", function () {
          exportFile("travelforge-expenses.csv", Core.expensesCsv(trip), "text/csv", "Expenses exported as CSV.");
        }), toolbar.firstChild);
        toolbar.insertBefore(button("Expense report", "secondary-button compact", function () {
          exportFile("travelforge-expense-report.txt", Core.expenseReportText(trip), "text/plain", "Expense report exported.");
        }), toolbar.firstChild);
      }
    };
    listSection(main, trip, config);
  }

  function renderPacking(main, trip) {
    var pack = Core.packingProgress(trip);
    var card = h("div", { class: "card" }, [
      h("h3", { text: "Packing progress" }),
      h("p", { text: pack.total ? pack.packed + " of " + pack.total + " packed (" + pack.percent + "%)" : "No packing items yet." })
    ]);
    card.appendChild(progressBar(pack.percent, false));
    if (pack.essentialMissing) card.appendChild(h("p", { class: "countdown", text: pack.essentialMissing + " essential item(s) still unpacked." }));
    if (pack.total) main.appendChild(card);
    var templateRow = h("div", { class: "toolbar" });
    var select = h("select", { class: "select-box", "aria-label": "Packing template" });
    Object.keys(Core.PACKING_TEMPLATES).forEach(function (name) {
      select.appendChild(h("option", { value: name, text: name + " template" }));
    });
    templateRow.appendChild(select);
    templateRow.appendChild(button("Apply template", "secondary-button", function () {
      var added = Core.applyPackingTemplate(trip, select.value);
      trip.updatedAt = Date.now(); save(); render();
      /* At the per-list cap, "already on the list" would be a lie: say
         which template items could not be added and why. */
      var onList = {};
      trip.packing.forEach(function (p) { onList[p.name.toLowerCase()] = true; });
      var missing = (Core.PACKING_TEMPLATES[select.value] || [])
        .filter(function (r) { return !onList[r[0].toLowerCase()]; }).length;
      if (missing) {
        toast((added ? added + " item(s) added from the " + select.value + " template. " : "") +
          missing + " template item(s) were not added: the packing list is at the " +
          Core.LIMITS.itemsPerList + "-item limit.", true);
      } else {
        toast(added ? added + " item(s) added from the " + select.value + " template." : "All template items are already on the list.");
      }
    }));
    var unpackButton = button("Unpack all", "secondary-button", function () {
      trip.packing.forEach(function (p) { p.packed = false; });
      save(); render(); toast("All items marked unpacked.");
    });
    unpackButton.disabled = !pack.packed;
    unpackButton.title = pack.packed ? "Mark every item unpacked" : "Nothing is packed yet";
    templateRow.appendChild(unpackButton);
    main.appendChild(templateRow);
    var config = {
      key: "packing", singular: "packing item", prefix: "pk", addLabel: "Add packing item",
      emptyTitle: "Packing list is empty", emptyMessage: "The fastest start is a template above. You can also add items one by one.",
      intro: "Only the item name is required. Mark essentials so they are never left behind.",
      fields: [
        { name: "name", label: "Item", maxlength: 120, required: true, placeholder: "For example: Passport or ID" },
        { name: "category", label: "Category", maxlength: 40 },
        { name: "qty", label: "Quantity", type: "number", min: "1", step: "1" },
        { name: "essential", label: "Essential", type: "checkbox" },
        { name: "packed", label: "Packed", type: "checkbox" }
      ],
      defaults: function () { return { category: "General", qty: 1 }; },
      validate: function (v) {
        var e = required("Item")(v.name);
        if (!(Number(v.qty) >= 1 && Number(v.qty) <= Core.LIMITS.qty)) e.push("Quantity must be between 1 and " + Core.LIMITS.qty + ".");
        return e;
      },
      fromValues: function (v) { v.qty = Number(v.qty); return v; },
      items: function (t) {
        return t.packing.slice().sort(function (a, b) {
          return (a.packed - b.packed) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name);
        });
      },
      row: function (t, item) {
        var check = h("input", { type: "checkbox", "aria-label": "Packed: " + item.name });
        check.checked = item.packed;
        check.addEventListener("change", function () {
          item.packed = check.checked; t.updatedAt = Date.now(); scheduleSave();
          renderKeepingFocus("Packed: " + item.name);
        });
        return h("div", { class: "item-row" + (item.packed ? " done" : "") }, [
          h("label", { class: "check-line" }, [check]),
          h("div", { class: "grow" }, [
            h("h4", { text: item.name + (item.qty > 1 ? " × " + item.qty : "") }),
            h("p", { text: item.category + (item.essential ? " · Essential" : "") })
          ]),
          rowActions(t, config, item)
        ]);
      }
    };
    listSection(main, trip, config);
  }

  function renderPlaces(main, trip) {
    var config = {
      key: "places", singular: "place", prefix: "pl", addLabel: "Add place",
      emptyTitle: "No places saved", emptyMessage: "Save sights, restaurants, and areas to visit, with priorities and offline notes.",
      intro: "Only the name is required. Coordinates are optional and stay on this device.",
      fields: [
        { name: "name", label: "Name", maxlength: 160, required: true, placeholder: "For example: Old town viewpoint" },
        { name: "area", label: "Area / address", maxlength: 120 },
        { name: "category", label: "Category", type: "select", options: Core.PLACE_CATEGORIES },
        { name: "priority", label: "Priority", type: "select", options: ["Must see", "Nice to see", "If time"] },
        { name: "lat", label: "Latitude (optional)", type: "number", step: "any", inputmode: "decimal" },
        { name: "lng", label: "Longitude (optional)", type: "number", step: "any", inputmode: "decimal" },
        { name: "notes", label: "Notes", type: "textarea" },
        { name: "visited", label: "Visited", type: "checkbox" }
      ],
      defaults: function () { return { category: "Sight", priority: "Nice to see", lat: "", lng: "" }; },
      validate: function (v) {
        var e = required("Name")(v.name);
        if (v.lat !== "" && !(Number(v.lat) >= -90 && Number(v.lat) <= 90)) e.push("Latitude must be between -90 and 90.");
        if (v.lng !== "" && !(Number(v.lng) >= -180 && Number(v.lng) <= 180)) e.push("Longitude must be between -180 and 180.");
        return e;
      },
      fromValues: function (v) {
        v.lat = v.lat === "" ? null : Number(v.lat);
        v.lng = v.lng === "" ? null : Number(v.lng);
        return v;
      },
      items: function (t) {
        var order = { "Must see": 0, "Nice to see": 1, "If time": 2 };
        return t.places.slice().sort(function (a, b) {
          return (a.visited - b.visited) || order[a.priority] - order[b.priority] || a.name.localeCompare(b.name);
        });
      },
      row: function (t, item) {
        var check = h("input", { type: "checkbox", "aria-label": "Visited: " + item.name });
        check.checked = item.visited;
        check.addEventListener("change", function () {
          item.visited = check.checked; t.updatedAt = Date.now(); scheduleSave();
          renderKeepingFocus("Visited: " + item.name);
        });
        return h("div", { class: "item-row" + (item.visited ? " done" : "") }, [
          h("label", { class: "check-line" }, [check]),
          h("div", { class: "grow" }, [
            h("h4", { text: item.name }),
            h("p", { text: [item.category, item.priority, item.area,
              item.lat !== null && item.lng !== null ? item.lat + ", " + item.lng : ""].filter(Boolean).join(" · ") }),
            item.notes ? h("p", { text: item.notes }) : null
          ]),
          rowActions(t, config, item)
        ]);
      }
    };
    listSection(main, trip, config);
  }

  function renderNotes(main, trip) {
    var config = {
      key: "notesList", singular: "note", prefix: "nt", addLabel: "Add note",
      emptyTitle: "No notes yet", emptyMessage: "Offline notes for addresses, emergency numbers, and plans. Pin the important ones.",
      intro: "Only the title is required. Pin a note to keep it at the top.",
      fields: [
        { name: "title", label: "Title", maxlength: 160, required: true, placeholder: "For example: Hotel address" },
        { name: "body", label: "Note", type: "textarea", maxlength: 20000, placeholder: "Write the note here. It is stored only on this device." },
        { name: "pinned", label: "Pinned", type: "checkbox" }
      ],
      defaults: function () { return {}; },
      validate: function (v) { return required("Title")(v.title); },
      fromValues: function (v) { v.updatedAt = Date.now(); return v; },
      items: function (t) {
        return t.notesList.slice().sort(function (a, b) {
          return (b.pinned - a.pinned) || b.updatedAt - a.updatedAt;
        });
      },
      row: function (t, item) {
        return h("div", { class: "item-row" }, [
          h("div", { class: "grow" }, [
            h("h4", { text: (item.pinned ? "Pinned · " : "") + item.title }),
            item.body ? h("p", { text: item.body }) : null
          ]),
          rowActions(t, config, item)
        ]);
      }
    };
    listSection(main, trip, config);
  }

  /* ---------- Trip form ---------- */
  function ratesToText(rates) {
    return Object.keys(rates || {}).map(function (k) { return k + "=" + rates[k]; }).join(", ");
  }
  function parseRates(text, budgetCurrency) {
    var rates = {}, errors = [];
    String(text || "").split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (pair) {
      var m = pair.match(/^([A-Za-z]{3})\s*=\s*([0-9]*\.?[0-9]+)$/);
      if (!m) { errors.push("Exchange rate “" + pair + "” must look like USD=0.92."); return; }
      var code = m[1].toUpperCase(), value = Number(m[2]);
      if (code === budgetCurrency) { errors.push("Do not add a rate for the budget currency itself."); return; }
      if (!(value > 0) || value > 1e6) { errors.push("Exchange rate for " + code + " must be greater than zero and at most 1000000."); return; }
      rates[code] = value;
    });
    return { rates: rates, errors: errors };
  }
  function openTripForm(trip) {
    var epochAtOpen = stateEpoch;
    var values = trip ? {
      title: trip.title, destination: trip.destination, country: trip.country,
      startDate: trip.startDate, endDate: trip.endDate, timezone: trip.timezone,
      budgetAmount: trip.budgetAmount || "", budgetCurrency: trip.budgetCurrency,
      rates: ratesToText(trip.rates), travelers: trip.travelers.join(", "), notes: trip.notes
    } : {
      timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
      budgetCurrency: state.settings.homeCurrency, budgetAmount: ""
    };
    openModal({
      title: trip ? "Edit trip" : "New trip",
      submitLabel: trip ? "Save changes" : "Create trip",
      intro: trip ? null
        : "Only the title is required. Add dates now if you know them; everything else can be added later under More options or Edit trip.",
      advancedLabel: "More options: timezone, budget, travelers, notes (optional)",
      advancedOpen: !!trip,
      values: values,
      fields: [
        { name: "title", label: "Trip title", maxlength: 120, required: true, placeholder: "For example: Lisbon long weekend" },
        { name: "destination", label: "Destination", maxlength: 120, placeholder: "City or region" },
        { name: "country", label: "Country", maxlength: 80 },
        { name: "startDate", label: "Start date", type: "date" },
        { name: "endDate", label: "End date", type: "date" },
        { name: "timezone", label: "Destination timezone", maxlength: 64, advanced: true, placeholder: "Europe/Lisbon", hint: "IANA name, for example Europe/Lisbon or America/New_York. Used for the countdown and calendar export. Defaults to this device's timezone." },
        { name: "budgetAmount", label: "Budget amount", type: "number", min: "0", step: "0.01", inputmode: "decimal", advanced: true, placeholder: "0.00" },
        { name: "budgetCurrency", label: "Budget currency (3-letter code)", maxlength: 3, advanced: true, placeholder: "EUR", hint: "For example EUR, USD, or GBP." },
        { name: "rates", label: "Exchange rates to budget currency", maxlength: 500, advanced: true, placeholder: "USD=0.92, GBP=1.17", hint: "Your own rates, for example USD=0.92, GBP=1.17. TravelForge never invents a rate." },
        { name: "travelers", label: "Travelers (comma separated)", maxlength: 500, advanced: true },
        { name: "notes", label: "Trip notes", type: "textarea", advanced: true }
      ],
      validate: function (v) {
        var errors = Core.validateTripInput(v);
        if (!trip && state.trips.length >= Core.LIMITS.trips) {
          errors.push("TravelForge holds at most " + Core.LIMITS.trips +
            " trips on this device. Export a backup and delete old trips before adding more, so nothing is silently lost on reload.");
        }
        if (!/^[A-Za-z]{3}$/.test(v.budgetCurrency || "")) errors.push("Budget currency must be a 3-letter code, for example EUR.");
        return errors.concat(parseRates(v.rates, (v.budgetCurrency || "").toUpperCase()).errors);
      },
      onSubmit: function (v) {
        /* Editing captures the old trip object; creating pushes onto the
           current state and stays safe across a remote adoption. */
        if (trip && staleEpoch(epochAtOpen, "change")) return;
        var budgetCurrency = v.budgetCurrency.toUpperCase();
        var raw = trip ? JSON.parse(JSON.stringify(trip)) : {
          itinerary: [], bookings: [], documents: [], expenses: [], packing: [], places: [], notesList: []
        };
        raw.title = v.title; raw.destination = v.destination; raw.country = v.country;
        raw.startDate = v.startDate; raw.endDate = v.endDate; raw.timezone = v.timezone || "UTC";
        raw.budget = { amount: v.budgetAmount === "" ? 0 : Number(v.budgetAmount), currency: budgetCurrency };
        raw.rates = parseRates(v.rates, budgetCurrency).rates;
        raw.travelers = v.travelers.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
        raw.notes = v.notes;
        raw.updatedAt = Date.now();
        if (!trip) raw.id = Core.makeId("trip");
        var seen = Object.create(null);
        state.trips.forEach(function (t) { if (!trip || t.id !== trip.id) seen[t.id] = true; });
        var clean = Core.sanitizeTrip(raw, seen);
        if (trip) {
          /* Preserve child item ids exactly as they were. */
          ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"].forEach(function (k) {
            clean[k] = trip[k];
          });
          if (!replaceTripById(clean)) {
            render();
            toast("This trip no longer exists (it may have been deleted in another tab), " +
              "so this change was NOT saved.", true);
            return;
          }
          save(); render(); toast("Trip saved.");
        } else {
          state.trips.push(clean);
          save(); toast("Trip created.");
          navigate({ name: "trip", tripId: clean.id, tab: "Overview" });
        }
      }
    });
  }
  function loadSample() {
    if (state.trips.length >= Core.LIMITS.trips) {
      toast("TravelForge already holds the maximum of " + Core.LIMITS.trips + " trips.", true);
      return;
    }
    var sample = Core.sampleState().trips[0];
    sample.id = Core.makeId("trip");
    /* Child ids in the sample are fixed (bk-1, it-1, ...): loading the
       sample twice would duplicate them across trips and share reveal
       state, so every child gets a fresh id too. */
    [["itinerary", "it"], ["bookings", "bk"], ["documents", "doc"],
     ["expenses", "ex"], ["packing", "pk"], ["places", "pl"],
     ["notesList", "nt"]].forEach(function (pair) {
      sample[pair[0]].forEach(function (item) { item.id = Core.makeId(pair[1]); });
    });
    state.trips.push(sample);
    save(); render(); toast("Sample trip added.");
  }

  /* ---------- Guide and Data ---------- */
  function renderGuide(main) {
    setTitle("Guide", "How to use TravelForge");
    var intro = h("div", { class: "card" }, [
      h("h3", { text: "Start in three steps" }),
      h("p", { text: "1. Create a trip (only a title is required). 2. Add itinerary items and bookings. 3. Track expenses and packing, then export a backup from Data & settings before you travel." }),
      h("p", { text: "TravelForge is an installable offline app for Android and Windows by A.R.J. This guide is also available as GUIDE.md with the app files." })
    ]);
    intro.appendChild(h("div", { class: "toolbar" }, [
      button("Create a trip", "primary-button compact", function () { openTripForm(null); }),
      button("Open Trips", "secondary-button compact", function () {
        navigate({ name: "trips", tripId: null, tab: "Overview" });
      })
    ]));
    main.appendChild(intro);
    var sections = window.TravelForgeGuide || [];
    var toc = h("nav", { class: "guide-toc", "aria-label": "Guide contents" },
      [h("h3", { text: "Contents" })]);
    var tocList = h("div", { class: "toolbar" });
    sections.forEach(function (section, i) {
      tocList.appendChild(button(section.title, "secondary-button compact", function () {
        var target = document.getElementById("guide-section-" + i);
        if (target) target.scrollIntoView({ block: "start" });
      }));
    });
    toc.appendChild(tocList);
    main.appendChild(toc);
    sections.forEach(function (section, i) {
      var guideSection = h("section", { class: "guide-section", id: "guide-section-" + i },
        [h("h3", { text: section.title })]);
      (Array.isArray(section.body) ? section.body : [section.body]).forEach(function (para) {
        guideSection.appendChild(h("p", { text: para }));
      });
      main.appendChild(guideSection);
    });
    var about = h("p", {}, [
      "TravelForge by A.R.J \u00B7 FORGE \u00B7 Project page: ",
      h("a", { href: REPO_URL, target: "_blank", rel: "noopener noreferrer", text: "github.com/ARJ-CODEX/travelforge" })
    ]);
    main.appendChild(about);
  }
  /* ---------- Pro & support ----------
     Free is complete. Pro features are planned entitlements; a license key can be
     format-checked and saved masked, but Pro activates only after verification,
     which is not available yet. Sponsor and crypto payment are placeholders:
     no links, wallet addresses, or checkout are published in the app. */
  function renderPro(main) {
    setTitle("Pro & support", "Optional Pro plan, license key, and support");
    var ent = Core.entitlementsFor(state.settings);
    var pro = state.settings.pro || Core.defaultProState();

    var planCard = h("div", { class: "card" }, [
      h("h3", { text: ent.plan === "pro" ? "Current plan: Pro" : "Current plan: Free" }),
      h("p", { text: ent.plan === "pro"
        ? "Your verified license is active on this device."
        : "TravelForge Free is complete: trips, itinerary, bookings, documents, expenses, packing, places, notes, search, backup, export, and print \u2014 no account, no ads, no time limit, up to 200 trips and 2,000 items per list on this device. Pro will add optional extras; nothing you use today will be taken away." })
    ]);
    if (pro.licenseStatus === "pending-verification") {
      planCard.appendChild(h("p", { class: "notice", text:
        "License key ending in " + pro.licenseLast4 + " is saved on this device and its format is valid. " +
        "Pro activates after license verification, which is not available yet, so your plan remains Free for now. " +
        "Keep your full key somewhere safe; only the last 4 characters are stored here." }));
    }
    main.appendChild(planCard);

    var freeCard = h("div", { class: "card" }, [h("h3", { text: "Included free" })]);
    Core.FREE_FEATURES.forEach(function (f) {
      freeCard.appendChild(h("div", { class: "item-row" }, [
        h("span", { class: "badge ok", text: "Free" }),
        h("div", { class: "grow" }, [h("h4", { text: f.name }), h("p", { text: f.description })])
      ]));
    });
    main.appendChild(freeCard);

    var proCard = h("div", { class: "card" }, [
      h("h3", { text: "TravelForge Pro (planned)" }),
      h("p", { text: "Pro is not on sale yet and there is no checkout in the app. These planned extras will be unlocked by a verified license key when Pro launches:" })
    ]);
    Core.PRO_FEATURES.forEach(function (f) {
      proCard.appendChild(h("div", { class: "item-row" }, [
        h("span", { class: "badge" + (ent.flags[f.id] ? " ok" : " red"),
          text: ent.flags[f.id] ? "Pro active" : "Pro planned" }),
        h("div", { class: "grow" }, [h("h4", { text: f.name }), h("p", { text: f.description })])
      ]));
    });
    main.appendChild(proCard);

    var keyCard = h("div", { class: "card" }, [
      h("h3", { text: "License key" }),
      h("p", { text: "If you already have a TravelForge Pro license key, enter it here. The app checks the key format (TF1-XXXXX-XXXXX-XXXXX-C) on this device and stores only the last 4 characters. Format validity alone does not activate Pro; activation requires verification when Pro launches." })
    ]);
    var keyInput = h("input", { type: "text", id: "license-key", maxlength: "32",
      placeholder: "TF1-XXXXX-XXXXX-XXXXX-C", autocomplete: "off", spellcheck: "false" });
    var keyError = h("div", { class: "form-errors", hidden: "", role: "alert" });
    keyCard.appendChild(h("div", { class: "field" }, [
      h("label", { for: "license-key", text: "Pro license key" }), keyInput,
      h("div", { class: "hint", text: "Letters and digits only; the key never contains I, L, O, 0, or 1." })
    ]));
    keyCard.appendChild(keyError);
    var keyActions = h("div", { class: "toolbar" }, [
      button("Check and save key", "primary-button", function () {
        var result = Core.validateLicenseKey(keyInput.value);
        if (!result.valid) {
          keyError.hidden = false;
          keyError.textContent = result.reason;
          keyInput.focus();
          return;
        }
        keyError.hidden = true;
        state.settings.pro = { plan: "free", licenseStatus: "pending-verification",
          licenseLast4: result.last4, keySavedAt: Date.now() };
        keyInput.value = "";
        save(); render();
        toast("Key format is valid and saved (ending in " + result.last4 + "). Pro activates after verification.");
      })
    ]);
    if (pro.licenseStatus !== "none") {
      keyActions.appendChild(button("Remove saved key", "secondary-button", function () {
        confirmDialog("Remove the saved license key?",
          "The saved key ending in " + pro.licenseLast4 + " will be removed from this device. Your trips and settings are not affected.",
          "Remove key", function () {
            state.settings.pro = Core.defaultProState();
            save(); render(); toast("Saved license key removed.");
          });
      }));
    }
    keyCard.appendChild(keyActions);
    main.appendChild(keyCard);

    var supportCard = h("div", { class: "card" }, [
      h("h3", { text: "Support TravelForge" }),
      h("p", { text: "Sponsor links will appear here once they are published by A.R.J. Until then, the best support is using TravelForge, keeping backups, and following the project page." }),
      h("p", { text: "Crypto payment gateway: planned with the Pro launch. No wallet address is published in the app yet \u2014 do not send payment to any address claiming to be TravelForge unless it is listed on the official project page." })
    ]);
    supportCard.appendChild(h("p", {}, [
      "Official project page: ",
      h("a", { href: REPO_URL, target: "_blank", rel: "noopener noreferrer", text: "github.com/ARJ-CODEX/travelforge" })
    ]));
    main.appendChild(supportCard);
    main.appendChild(h("p", { text: "TravelForge by A.R.J \u00B7 FORGE. Free features never require payment, an account, or a connection." }));
  }
  function renderData(main) {
    setTitle("Data & settings", "Backup, export, print, and settings");
    var backup = h("div", { class: "card" }, [
      h("h3", { text: "Backup and restore" }),
      h("p", { text: "Export a full JSON backup of every trip. Importing shows a preview first and keeps your current data as an undo snapshot before replacing anything; the file is validated strictly and hostile entries are rejected or cleaned." })
    ]);
    var fileInput = h("input", { type: "file", accept: ".json,application/json", "aria-label": "Choose a TravelForge backup file" });
    fileInput.style.display = "none";
    fileInput.addEventListener("change", function () {
      var file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) { toast("Backup file is larger than 8 MB.", true); return; }
      trackOperation(file.text()).then(function (text) {
        var imported, rawImport;
        try {
          var detailed = Core.parseImportDetailed(text);
          imported = detailed.state; rawImport = detailed.raw;
        }
        catch (e) { toast(e.message, true); return; }
        var body = h("div");
        body.appendChild(h("p", { text: "This backup contains " + imported.trips.length +
          " trip(s). Importing replaces the " + state.trips.length +
          " trip(s) currently on this device. Your current data is kept as an undo snapshot first, " +
          "so you can restore it from Data & settings if this was a mistake." }));
        var list = h("ul", { class: "preview-list" });
        Core.importPreview(imported).slice(0, 20).forEach(function (t) {
          list.appendChild(h("li", { text: t.title +
            (t.destination ? " \u00B7 " + t.destination : "") +
            (t.startDate ? " \u00B7 " + t.startDate + " to " + (t.endDate || "?") : "") +
            " \u00B7 " + t.counts.itinerary + " itinerary, " + t.counts.bookings +
            " bookings, " + t.counts.expenses + " expenses, " + t.counts.packing + " packing" }));
        });
        if (imported.trips.length > 20) {
          list.appendChild(h("li", { text: "\u2026and " + (imported.trips.length - 20) + " more trip(s)." }));
        }
        body.appendChild(list);
        var limitReport = { rawTrips: 0, truncatedLists: [], droppedItems: 0,
          clampedNumbers: 0 };
        try { limitReport = Core.importLimitReport(rawImport, imported); }
        catch (e) { /* already validated */ }
        if (limitReport.rawTrips > imported.trips.length) {
          body.appendChild(h("p", { text: "Warning: this backup contains " + limitReport.rawTrips +
            " trip(s), but TravelForge loads at most " + Core.LIMITS.trips +
            " trips. Only " + imported.trips.length + " trip(s) will be imported." }));
        }
        if (limitReport.truncatedLists.length) {
          body.appendChild(h("p", { text: "Warning: " + limitReport.truncatedLists.length +
            " list(s) in this backup exceed the limit of " + Core.LIMITS.itemsPerList +
            " items per list (" + limitReport.truncatedLists.map(function (t) {
              return t.trip + " " + t.list + ": " + t.raw + " in the backup, " + t.kept + " kept";
            }).join("; ") + "). " + limitReport.droppedItems +
            " item(s) will NOT be imported." }));
        }
        if (limitReport.unknownFields) {
          body.appendChild(h("p", { text: "Warning: " + limitReport.unknownFields +
            " unknown field(s) in this backup are not understood by this version " +
            "and will NOT be imported." }));
        }
        if (limitReport.clampedNumbers) {
          body.appendChild(h("p", { text: "Warning: " + limitReport.clampedNumbers +
            " number(s) in this backup are outside the allowed range (for " +
            "example an amount over the limit or coordinates past the poles) " +
            "and will be adjusted to the nearest allowed value." }));
        }
        if (limitReport.invalidItems) {
          body.appendChild(h("p", { text: "Warning: " + limitReport.invalidItems +
            " item(s) in this backup could not be read (missing required fields) " +
            "and will NOT be imported." }));
        }
        openModal({
          title: "Preview backup before replacing data",
          body: body,
          actions: [
            { label: "Cancel", cls: "secondary-button" },
            { label: "Import and replace", cls: "danger-button", onClick: function () {
              if (!snapshotUndo("data before backup import")) {
                toast("Could not keep an undo snapshot (storage full). Export a backup first, then import again.", true);
                return;
              }
              var previous = state;
              state = imported;
              stateEpoch++;
              if (!save()) {
                if (!saveConflict) {
                  state = previous;
                  save();
                  render();
                  toast("Import was NOT saved (storage full). Your previous data was kept.", true);
                }
                return;
              }
              render();
              toast("Backup imported: " + imported.trips.length + " trip(s).",
                false, "Undo", restoreUndo);
            } }
          ]
        });
      }).catch(function () { toast("Could not read that file.", true); });
    });
    backup.appendChild(h("div", { class: "toolbar" }, [
      button("Export backup (JSON)", "primary-button", exportBackup),
      button("Import backup", "secondary-button", function () { fileInput.click(); }),
      fileInput
    ]));
    main.appendChild(backup);
    var undo = readUndo();
    if (undo) {
      main.appendChild(h("div", { class: "card" }, [
        h("h3", { text: "Undo available" }),
        h("p", { text: "Restore " + undo.label + " (" + undo.state.trips.length +
          " trip(s)). Restoring swaps with your current data, so it can be undone again." }),
        button("Restore undo snapshot", "secondary-button", restoreUndo)
      ]));
    }

    var corruptRaw = null;
    try { corruptRaw = localStorage.getItem(CORRUPT_KEY); } catch (e) { /* unavailable */ }
    if (corruptRaw) {
      main.appendChild(h("div", { class: "card" }, [
        h("h3", { text: "Preserved unreadable data" }),
        h("p", { text: "Earlier saved data could not be read and was preserved on this device (" +
          corruptRaw.length + " characters) instead of being overwritten. " +
          "Download it for recovery or inspection, then delete the preserved copy to free storage." }),
        h("div", { class: "toolbar" }, [
          button("Download preserved data", "secondary-button", function () {
            download("travelforge-preserved-unreadable.json", corruptRaw);
          }),
          button("Delete preserved copy", "danger-button", function () {
            confirmDialog("Delete preserved unreadable data?",
              "The preserved copy will be permanently deleted from this device. Download it first if you may need it for recovery.",
              "Delete preserved copy", function () {
                var result = deletePreservedCopy(corruptRaw);
                render(); toast(result.message, !result.ok || result.blocked);
              });
          })
        ])
      ]));
    }
    if (corruptBlocked) {
      /* Preservation failed (storage full, or an older preserved copy holds
         the slot), so there may be no preserved copy to download above.
         The unreadable original still sits in the main storage key: offer
         downloading those exact bytes so recovery is never a dead end. */
      var primaryRaw = null;
      try { primaryRaw = localStorage.getItem(STORAGE_KEY); } catch (e) { /* unavailable */ }
      var blockedChildren = [
        h("h3", { text: "Saving is blocked to protect unreadable data" }),
        h("p", { text: "TravelForge will not overwrite the unreadable saved data because it " +
          "could not be preserved separately (storage full, or an earlier preserved copy " +
          "exists). Download the unreadable data for recovery, free storage space, then " +
          "reload the app." })
      ];
      if (primaryRaw && primaryRaw !== corruptRaw) {
        blockedChildren.push(h("div", { class: "toolbar" }, [
          button("Download unreadable saved data", "secondary-button", function () {
            download("travelforge-unreadable-saved-data.json", primaryRaw);
          })
        ]));
      }
      main.appendChild(h("div", { class: "card" }, blockedChildren));
    }
    var exportsCard = h("div", { class: "card" }, [h("h3", { text: "Trip exports and print" })]);
    if (!state.trips.length) {
      exportsCard.appendChild(h("p", { text: "Create a trip first." }));
    } else {
      var select = h("select", { class: "select-box", "aria-label": "Trip to export" });
      state.trips.forEach(function (t) { select.appendChild(h("option", { value: t.id, text: t.title })); });
      exportsCard.appendChild(h("div", { class: "toolbar" }, [
        select,
        button("Expenses CSV", "secondary-button compact", function () {
          exportTripFile(tripById(select.value), "travelforge-expenses.csv", Core.expensesCsv, "text/csv", "Expenses exported.");
        }),
        button("Itinerary CSV", "secondary-button compact", function () {
          exportTripFile(tripById(select.value), "travelforge-itinerary.csv", Core.itineraryCsv, "text/csv", "Itinerary exported.");
        }),
        button("Calendar (.ics)", "secondary-button compact", function () {
          exportTripFile(tripById(select.value), "travelforge-itinerary.ics", Core.itineraryIcs, "text/calendar", "Calendar file exported.");
        }),
        button("Expense report", "secondary-button compact", function () {
          exportTripFile(tripById(select.value), "travelforge-expense-report.txt", Core.expenseReportText, "text/plain", "Expense report exported.");
        }),
        button("Print summary", "secondary-button compact", function () { printTrip(tripById(select.value)); })
      ]));
    }
    main.appendChild(exportsCard);

    var settings = h("div", { class: "card" }, [h("h3", { text: "Settings" })]);
    var currencyInput = h("input", { type: "text", id: "home-currency", maxlength: "3",
      value: state.settings.homeCurrency, placeholder: "EUR" });
    var motionCheck = h("input", { type: "checkbox", "aria-label": "Reduce motion" });
    motionCheck.checked = !!state.settings.reduceMotion;
    settings.appendChild(h("div", { class: "field" }, [
      h("label", { for: "home-currency", text: "Home currency (3-letter code, for example EUR)" }),
      currencyInput,
      h("div", { class: "hint", text: "Used as the default budget currency for new trips." })
    ]));
    settings.appendChild(h("label", { class: "check-line" }, [motionCheck, "Reduce motion"]));
    settings.appendChild(h("div", { class: "toolbar" }, [
      button("Save settings", "primary-button", function () {
        if (!/^[A-Za-z]{3}$/.test(currencyInput.value)) { toast("Home currency must be a 3-letter code.", true); return; }
        state.settings.homeCurrency = currencyInput.value.toUpperCase();
        state.settings.reduceMotion = motionCheck.checked;
        save(); render(); toast("Settings saved.");
      })
    ]));
    main.appendChild(settings);

    var sampleCard = h("div", { class: "card" }, [
      h("h3", { text: "Sample trip" }),
      h("p", { text: "Add the labeled sample trip to explore TravelForge without touching your own trips. You can edit or delete it at any time." }),
      button("Load sample trip", "secondary-button", loadSample)
    ]);
    main.appendChild(sampleCard);

    var danger = h("div", { class: "card" }, [
      h("h3", { text: "Delete all data" }),
      h("p", { text: "Removes every trip and setting from this device. Export a backup first if you may need the data again; one undo snapshot is also kept." }),
      button("Delete all data", "danger-button", function () {
        var epochAtOpen = stateEpoch;
        confirmDialog("Delete all TravelForge data?", "Every trip on this device will be deleted. An undo snapshot is kept in Data & settings.", "Delete everything", function () {
          if (staleEpoch(epochAtOpen, "deletion")) return;
          withUndoOrConfirm("all data before deletion", epochAtOpen, function (hasUndo) {
            var previousState = state;
            state = Core.emptyState();
            stateEpoch++;
            state.settings.seeded = true;
            if (!save()) {
              if (!saveConflict) { state = previousState; render(); }
              return;
            }
            render();
            if (hasUndo) toast("All data deleted.", false, "Undo", restoreUndo);
            else toast("All data deleted (no undo snapshot could be kept).");
          });
        });
      })
    ]);
    main.appendChild(danger);
    main.appendChild(h("p", {}, [
      "TravelForge by A.R.J \u00B7 FORGE \u00B7 Offline and private: no account, tracking, or advertising. Project page: ",
      h("a", { href: REPO_URL, target: "_blank", rel: "noopener noreferrer", text: "github.com/ARJ-CODEX/travelforge" })
    ]));
  }

  function printTrip(trip) {
    if (!trip) {
      toast("That trip no longer exists, so nothing was printed. The latest data is shown.", true);
      render();
      return;
    }
    var area = $("print-area");
    area.textContent = "";
    area.appendChild(h("h1", { text: trip.title }));
    area.appendChild(h("p", { text: [trip.destination, trip.country].filter(Boolean).join(", ") + " · " +
      fmtDate(trip.startDate) + " → " + fmtDate(trip.endDate) + " · " + trip.timezone }));
    if (trip.travelers.length) area.appendChild(h("p", { text: "Travelers: " + trip.travelers.join(", ") }));
    area.appendChild(h("h2", { text: "Itinerary" }));
    var table = h("table");
    table.appendChild(h("tr", {}, [h("th", { text: "Date" }), h("th", { text: "Time" }), h("th", { text: "Item" }), h("th", { text: "Location" })]));
    Core.sortedItinerary(trip).forEach(function (i) {
      table.appendChild(h("tr", {}, [h("td", { text: fmtDate(i.date) }), h("td", { text: i.time || "" }),
        h("td", { text: i.title }), h("td", { text: i.location })]));
    });
    area.appendChild(table);
    area.appendChild(h("h2", { text: "Bookings" }));
    trip.bookings.forEach(function (b) {
      area.appendChild(h("p", { text: b.type + ": " + b.provider + (b.confirmation ? " · " + b.confirmation : "") +
        (b.startDate ? " · " + fmtDate(b.startDate) : "") + (b.location ? " · " + b.location : "") }));
    });
    var summary = Core.expenseSummary(trip);
    area.appendChild(h("h2", { text: "Expenses" }));
    Object.keys(summary.byCurrency).forEach(function (cur) {
      area.appendChild(h("p", { text: cur + ": " + Core.formatMoney(summary.byCurrency[cur], cur) }));
    });
    area.appendChild(h("h2", { text: "Packing" }));
    area.appendChild(h("p", { text: trip.packing.map(function (p) {
      return (p.packed ? "[x] " : "[ ] ") + p.name + (p.qty > 1 ? " × " + p.qty : "");
    }).join(" · ") || "No packing items." }));
    area.appendChild(h("h2", { text: "Places" }));
    trip.places.forEach(function (p) {
      area.appendChild(h("p", { text: p.name + (p.area ? " · " + p.area : "") + " · " + p.priority }));
    });
    var split = Core.expenseSplit(trip);
    if (split.hasSplit && split.settlements.length) {
      area.appendChild(h("h2", { text: "Settlements" }));
      split.settlements.forEach(function (m) {
        area.appendChild(h("p", { text: m.from + " pays " + m.to + " " +
          Core.formatMoney(m.amount, split.currency) }));
      });
    }
    area.appendChild(h("p", { text: "Keep this summary private: it contains confirmation codes you entered." }));
    area.appendChild(h("p", { text: "TravelForge by A.R.J" }));
    if (isNative()) {
      /* WebView has no print dialog: share a printable HTML summary. */
      exportFile("travelforge-trip-summary.html",
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>TravelForge trip summary</title>" +
        "<style>body{font-family:Georgia,serif;color:#111;background:#fff;padding:24px}" +
        "table{border-collapse:collapse}th,td{border:1px solid #555;padding:4px 8px;text-align:left}</style>" +
        "</head><body>" + area.innerHTML + "</body></html>", "text/html",
        "Summary file saved or shared.");
      return;
    }
    window.print();
  }

  /* ---------- Drawer, lifecycle, boot ---------- */
  function openDrawer() {
    $("sidebar").classList.add("open");
    $("drawer-backdrop").hidden = false;
    $("menu-button").setAttribute("aria-expanded", "true");
  }
  function closeDrawer() {
    $("sidebar").classList.remove("open");
    $("drawer-backdrop").hidden = true;
    $("menu-button").setAttribute("aria-expanded", "false");
  }
  function startCountdownTimer() {
    stopCountdownTimer();
    countdownTimer = setInterval(function () {
      document.querySelectorAll("[data-countdown-trip]").forEach(function (el) {
        var trip = tripById(el.getAttribute("data-countdown-trip"));
        if (trip) el.textContent = Core.countdown(trip).label;
      });
    }, 60000);
  }
  function stopCountdownTimer() {
    if (countdownTimer !== null) { clearInterval(countdownTimer); countdownTimer = null; }
  }
  window.addEventListener("pagehide", function () { stopCountdownTimer(); flushSave(); });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { stopCountdownTimer(); flushSave(); }
    else startCountdownTimer();
  });

  $("menu-button").addEventListener("click", openDrawer);
  $("close-menu-button").addEventListener("click", closeDrawer);
  $("drawer-backdrop").addEventListener("click", closeDrawer);
  $("back-button").addEventListener("click", function () { goBack(); });
  $("new-trip-button").addEventListener("click", function () { openTripForm(null); });
  try { history.replaceState({ tf: true, view: view }, ""); } catch (e) { /* embedded shell */ }
  hookNativeBack();
  render();
  if (pendingNotice) toast(pendingNotice, true);
  startCountdownTimer();
  if (!isNative() && "serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch(function () { /* offline cache is progressive enhancement */ });
  }
  /* Exposed for automated browser tests only; no user data leaves the device. */
  window.__travelforge = { getState: function () { return state; }, navigate: navigate, version: Core.VERSION };

/* ---- Back law (2026-12-17) by A.R.J ----
   Internal Back is immediate unless unsaved data or a running operation
   would be lost. Back on the root screen (Android) and closing the desktop
   window ask Stay/Exit first. The Android shell calls __arjBack(); the
   desktop shell calls __arjRequestExit() and closes only if it resolves
   true. */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var NAME = "TravelForge", RED_DOMINANT = false;
  var open = false, settle = null, backdropEl = null, lastFocus = null;
  var exitFlushFailedOnce = false;
  function warning() { try {
    if (inFlight > 0) return "An operation is still running and will be interrupted if you exit.";
    /* A debounced change is unsaved work too: flush it now so the warning
       below reflects reality instead of letting exit discard it silently. */
    if (storageDirty || saveTimer !== null) flush();
    if (unsavedWarning || storageDirty) return "Your latest change has not been saved and will be lost if you exit.";
    if (modalStack.some(function (e) { return e.dirty; })) return "A form has unsaved changes that will be lost if you exit.";
    return settingsDirty() ? "Your settings changes have not been saved and will be lost if you exit." : null;
  } catch (e) { return null; } }
  function flush() { try { flushSave(); } catch (e) { /* best effort before exit */ } }
  function closeDialog(result) {
    if (!open) return;
    open = false;
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    var s = settle; settle = null;
    if (s) s(result);
  }
  function exitNow() {
    flush();
    if ((unsavedWarning || storageDirty) && !exitFlushFailedOnce) {
      /* The flush failed (full storage or a cross-tab conflict): do not
         close over the lost change. Staying lets the user export a backup;
         choosing Exit again discards it knowingly. */
      exitFlushFailedOnce = true;
      toast("Your latest change could not be saved, so TravelForge did not exit. " +
        "Stay to export a backup, or choose Exit again to discard the change.", true);
      return;
    }
    exitFlushFailedOnce = false;
    closeDialog(true);
    try {
      if (window.ArjNative && window.ArjNative.exitApp) { window.ArjNative.exitApp(); return; }
      var cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (cap && cap.exitApp) { cap.exitApp(); return; }
    } catch (e) { /* desktop shell closes via the resolved promise */ }
  }
  function showDialog(title, body, stayLabel, exitLabel, onExit) {
    if (open) return Promise.resolve(false);
    open = true;
    lastFocus = document.activeElement;
    return new Promise(function (resolve) {
      settle = resolve;
      var gold = "#f5c542", red = "#e8102e";
      backdropEl = document.createElement("div");
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      backdropEl.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;" +
        "align-items:center;justify-content:center;padding:20px;box-sizing:border-box;" +
        "background:rgba(0,0,0,.66);backdrop-filter:blur(3px)";
      var panel = document.createElement("div");
      panel.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;border-radius:18px;" +
        "padding:24px;color:#fff;font:inherit;border:1px solid " + gold + ";" +
        "box-shadow:0 24px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.25);" +
        "background:" + (RED_DOMINANT
          ? "linear-gradient(150deg,#5c0a12 0%,#a30d20 34%,#160507 72%,#0b0b0f 100%)"
          : "linear-gradient(150deg,#26262e 0%,#0b0b0f 55%,#1a0508 100%)");
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.35rem;line-height:1.25;color:" + gold;
      var p = document.createElement("p");
      p.textContent = body;
      p.style.cssText = "margin:0 0 20px;line-height:1.55;font-size:1rem";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;justify-content:flex-end";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.style.cssText = "min-height:48px;padding:12px 26px;border-radius:999px;cursor:pointer;" +
          "font:inherit;font-weight:700;font-size:1rem;" +
          (primary
            ? "border:1px solid " + gold + ";color:#fff;background:linear-gradient(180deg,#ff3350," + red + " 55%,#8f0a1d);box-shadow:0 8px 22px rgba(232,16,46,.45),inset 0 1px 0 rgba(255,255,255,.5)"
            : "border:1px solid " + gold + ";color:" + gold + ";background:linear-gradient(180deg,#2c2c34,#0b0b0f);box-shadow:inset 0 1px 0 rgba(255,255,255,.25)");
        return b;
      }
      var stay = button(stayLabel, false), exit = button(exitLabel, true);
      stay.addEventListener("click", function () { closeDialog(false); });
      exit.addEventListener("click", function () { onExit(); });
      backdropEl.addEventListener("mousedown", function (e) { if (e.target === backdropEl) closeDialog(false); });
      backdropEl.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(false); }
        if (e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          (document.activeElement === stay ? exit : stay).focus();
        }
      });
      row.appendChild(stay); row.appendChild(exit);
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(row);
      backdropEl.appendChild(panel);
      document.body.appendChild(backdropEl);
      stay.focus();
    });
  }
  function showExit() {
    exitFlushFailedOnce = false;
    var w = warning();
    return showDialog("Exit " + NAME + "?",
      w ? w + " Exit anyway, or stay?" : "You are on the main screen. Exit " + NAME + ", or stay?",
      "Stay", "Exit", exitNow);
  }
  function showDiscard(onDiscard) {
    return showDialog("Discard unsaved changes?",
      "These settings have not been saved. Discard them, or keep editing?",
      "Keep editing", "Discard changes", function () { closeDialog(true); onDiscard(); });
  }
  window.__arjRequestExit = function () { return showExit(); };
  window.__arjShowDiscard = showDiscard;
  window.__arjBack = function () {
    if (open) { closeDialog(false); return true; }
    if (document.querySelector(".arj-guide-backdrop")) { try { history.back(); } catch (e) {} return true; }
    if (modalStack.length) { requestCloseModal(); return true; }
    if (!$("drawer-backdrop").hidden) { closeDrawer(); return true; }
    if (settingsDirty()) { showDiscard(function () { goBack(true); }); return true; }
    if (view.name !== "dashboard") { goBack(true); return true; }
    showExit();
    return true;
  };
})();

})();
