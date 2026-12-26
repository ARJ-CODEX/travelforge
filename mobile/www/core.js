/* TravelForge core logic by A.R.J. Pure, dependency-free, testable in Node and the browser. */
(function (global) {
  "use strict";
  var VERSION = 1;
  var LIMITS = { trips: 200, itemsPerList: 2000, text: 4000, shortText: 200, amount: 1e9, qty: 9999 };
  var CATEGORIES = ["Transport", "Lodging", "Food", "Activities", "Shopping", "Fees", "Health", "Other"];
  var BOOKING_TYPES = ["Flight", "Hotel", "Train", "Car rental", "Ferry", "Tour", "Restaurant", "Other"];
  var ITINERARY_TYPES = ["Flight", "Stay", "Transport", "Sight", "Food", "Activity", "Meeting", "Free time", "Other"];
  var DOCUMENT_TYPES = ["Passport", "ID card", "Visa", "Ticket", "Insurance", "Reservation", "License", "Other"];
  var PLACE_CATEGORIES = ["Sight", "Food", "Nature", "Museum", "Shopping", "Stay", "Transport", "Other"];
  var PACKING_TEMPLATES = {
    "City break": [["Passport or ID", "Documents", 1, true], ["Phone charger", "Electronics", 1, true], ["Comfortable shoes", "Clothing", 1, true], ["Light jacket", "Clothing", 1, false], ["Toiletries", "Care", 1, false], ["Reusable bottle", "Gear", 1, false], ["Payment card", "Documents", 1, true], ["Umbrella", "Gear", 1, false]],
    "Beach": [["Swimwear", "Clothing", 2, true], ["Sunscreen", "Care", 1, true], ["Towel", "Gear", 1, false], ["Sandals", "Clothing", 1, false], ["Sunglasses", "Gear", 1, false], ["Dry bag", "Gear", 1, false], ["After-sun lotion", "Care", 1, false]],
    "Business": [["Passport or ID", "Documents", 1, true], ["Laptop and charger", "Electronics", 1, true], ["Formal outfit", "Clothing", 1, true], ["Presentation backup", "Electronics", 1, false], ["Business cards", "Documents", 10, false], ["Wrinkle spray", "Care", 1, false]],
    "Winter": [["Insulated coat", "Clothing", 1, true], ["Thermal layers", "Clothing", 2, true], ["Gloves and hat", "Clothing", 1, true], ["Waterproof boots", "Clothing", 1, true], ["Lip balm", "Care", 1, false], ["Hand warmers", "Gear", 4, false]],
    "Camping": [["Tent", "Gear", 1, true], ["Sleeping bag", "Gear", 1, true], ["Headlamp", "Gear", 1, true], ["Water filter", "Gear", 1, false], ["First-aid kit", "Care", 1, true], ["Stove and fuel", "Gear", 1, false], ["Map and compass", "Gear", 1, false]],
    "Family": [["Documents for everyone", "Documents", 1, true], ["Snacks", "Food", 4, false], ["Change of clothes", "Clothing", 2, false], ["Medicines", "Care", 1, true], ["Entertainment", "Gear", 1, false], ["Wet wipes", "Care", 1, false]]
  };

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function str(v, max) {
    if (typeof v !== "string") return "";
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").slice(0, max || LIMITS.shortText).trim();
  }
  function num(v, min, max, fallback) {
    var n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }
  function bool(v) { return v === true; }
  /* Duplicate names are the same person: keeping both charged them a double
     share in expense splits and duplicated them in traveler lists. */
  function dedupeNames(names) {
    var seen = Object.create(null), out = [];
    names.forEach(function (n) { if (!seen[n]) { seen[n] = true; out.push(n); } });
    return out;
  }
  function oneOf(v, list, fallback) { return list.indexOf(v) >= 0 ? v : fallback; }
  var idCounter = 0;
  function makeId(prefix) {
    idCounter += 1;
    var rand = "";
    try {
      var buf = new Uint32Array(2);
      (global.crypto || require("crypto").webcrypto).getRandomValues(buf);
      rand = buf[0].toString(36) + buf[1].toString(36);
    } catch (e) { rand = Math.random().toString(36).slice(2, 10); }
    return (prefix || "id") + "-" + Date.now().toString(36) + "-" + idCounter.toString(36) + "-" + rand;
  }
  function safeId(v, seen, prefix) {
    var id = typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v) ? v : makeId(prefix);
    if (seen[id]) id = makeId(prefix);
    seen[id] = true;
    return id;
  }
  /* Date-only handling: all arithmetic in UTC so DST and local offsets never shift a calendar day. */
  function isValidDate(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = v.split("-").map(Number);
    if (p[0] < 1900 || p[0] > 2200 || p[1] < 1 || p[1] > 12 || p[2] < 1 || p[2] > 31) return false;
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }
  function dateOr(v, fallback) { return isValidDate(v) ? v : (fallback || ""); }
  function isValidTime(v) { return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v); }
  function timeOr(v) { return isValidTime(v) ? v : ""; }
  function dayNumber(dateStr) {
    var p = dateStr.split("-").map(Number);
    return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
  }
  function addDays(dateStr, days) {
    var d = new Date((dayNumber(dateStr) + days) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(a, b) { return isValidDate(a) && isValidDate(b) ? dayNumber(b) - dayNumber(a) : null; }
  function tripDays(trip) {
    var d = daysBetween(trip.startDate, trip.endDate);
    return d === null || d < 0 ? 0 : d + 1;
  }
  function isValidTimeZone(tz) {
    if (typeof tz !== "string" || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
  }
  /* Calendar date "today" in a given IANA timezone, independent of the device timezone. */
  var formatterCache = {};
  function cachedFormatter(key, make) {
    if (!formatterCache[key]) formatterCache[key] = make();
    return formatterCache[key];
  }
  function todayInTimeZone(tz, now) {
    var d = now ? new Date(now) : new Date();
    if (!isValidTimeZone(tz)) return d.toISOString().slice(0, 10);
    var fmt = cachedFormatter("day:" + tz, function () {
      return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    });
    var parts = fmt.formatToParts(d);
    var m = {};
    parts.forEach(function (p) { m[p.type] = p.value; });
    return m.year + "-" + m.month + "-" + m.day;
  }
  /* Convert a wall-clock date+time in an IANA timezone to a UTC instant.
     Iterates the Intl-derived offset so DST transitions resolve correctly.
     Convention for edge times (pinned by tests): a nonexistent
     spring-forward time shifts forward by the gap (02:30 on a 02:00-03:00
     gap day becomes 03:30 local), and an ambiguous fall-back time resolves
     to its first (daylight) occurrence. */
  function zonedTimeToUtc(dateStr, timeStr, tz) {
    if (!isValidDate(dateStr) || !isValidTime(timeStr)) return null;
    var zone = isValidTimeZone(tz) ? tz : "UTC";
    var dp = dateStr.split("-").map(Number), tp = timeStr.split(":").map(Number);
    var guess = Date.UTC(dp[0], dp[1] - 1, dp[2], tp[0], tp[1]);
    for (var i = 0; i < 3; i++) {
      var fmt = cachedFormatter("zoned:" + zone, function () {
        return new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23",
          year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
      });
      var parts = fmt.formatToParts(new Date(guess));
      var m = {}; parts.forEach(function (x) { m[x.type] = Number(x.value); });
      var seen = Date.UTC(m.year, m.month - 1, m.day, m.hour % 24, m.minute, m.second);
      var diff = Date.UTC(dp[0], dp[1] - 1, dp[2], tp[0], tp[1]) - seen;
      if (diff === 0) break;
      guess += diff;
    }
    return new Date(guess);
  }
  function maskSecret(v) {
    var t = typeof v === "string" ? v.trim() : "";
    if (!t) return "";
    return t.length <= 4 ? "\u2022\u2022\u2022\u2022" : "\u2022\u2022\u2022\u2022" + t.slice(-4);
  }
  function countdown(trip, now) {
    var today = todayInTimeZone(trip.timezone, now);
    var toStart = daysBetween(today, trip.startDate);
    var toEnd = daysBetween(today, trip.endDate);
    if (toStart === null) return { phase: "unknown", days: null, label: "Dates not set" };
    if (toStart > 1) return { phase: "upcoming", days: toStart, label: toStart + " days to go" };
    if (toStart === 1) return { phase: "upcoming", days: 1, label: "Tomorrow" };
    if (toStart === 0) return { phase: "today", days: 0, label: "Starts today" };
    if (toEnd !== null && toEnd >= 0) return { phase: "active", days: toEnd, label: toEnd === 0 ? "Last day" : "On trip · " + (toEnd + 1) + " days left" };
    /* Started but no end date set: open-ended, not completed. */
    if (toEnd === null) return { phase: "active", days: null, label: "On trip · no end date set" };
    return { phase: "past", days: toEnd, label: "Completed" };
  }
  function currency(v, fallback) {
    var c = typeof v === "string" ? v.toUpperCase().trim() : "";
    return /^[A-Z]{3}$/.test(c) ? c : (fallback || "USD");
  }
  function formatMoney(amount, cur) {
    try {
      var c = currency(cur);
      return cachedFormatter("money:" + c, function () {
        return new Intl.NumberFormat("en-US", { style: "currency", currency: c });
      }).format(amount);
    } catch (e) { return currency(cur) + " " + Number(amount).toFixed(2); }
  }
  function safeUrl(v) {
    var s = str(v, 500);
    if (!s) return "";
    try {
      var u = new URL(s);
      return u.protocol === "https:" ? u.href : "";
    } catch (e) { return ""; }
  }

  function sanitizeList(raw, seen, fn) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length && out.length < LIMITS.itemsPerList; i++) {
      if (!isObj(raw[i])) continue;
      var item = fn(raw[i], seen);
      if (item) out.push(item);
    }
    return out;
  }
  function sanitizeTrip(raw, seen) {
    if (!isObj(raw)) return null;
    var title = str(raw.title, 120);
    if (!title) return null;
    var start = dateOr(raw.startDate), end = dateOr(raw.endDate);
    if (start && end && daysBetween(start, end) < 0) { var t = start; start = end; end = t; }
    /* Accept both the nested budget object (forms, sample) and the flat
       budgetAmount/budgetCurrency fields (stored trips re-sanitized on item edits);
       reading only the nested form silently wiped the budget on every item edit. */
    var budget = isObj(raw.budget) ? raw.budget
      : { amount: raw.budgetAmount, currency: raw.budgetCurrency };
    var rates = {};
    if (isObj(raw.rates)) {
      Object.keys(raw.rates).slice(0, 60).forEach(function (k) {
        if (/^[A-Z]{3}$/.test(k)) {
          var r = num(raw.rates[k], 0, 1e6, 0);
          if (r > 0) rates[k] = r;
        }
      });
    }
    var travelers = Array.isArray(raw.travelers)
      ? dedupeNames(raw.travelers.map(function (x) { return str(x, 60); }).filter(Boolean)).slice(0, 30) : [];
    return {
      id: safeId(raw.id, seen, "trip"),
      title: title,
      destination: str(raw.destination, 120),
      country: str(raw.country, 80),
      startDate: start, endDate: end,
      timezone: isValidTimeZone(raw.timezone) ? raw.timezone : "UTC",
      budgetAmount: num(budget.amount, 0, LIMITS.amount, 0),
      budgetCurrency: currency(budget.currency),
      rates: rates,
      travelers: travelers,
      notes: str(raw.notes, LIMITS.text),
      archived: bool(raw.archived),
      createdAt: num(raw.createdAt, 0, 4102444800000, Date.now()),
      updatedAt: num(raw.updatedAt, 0, 4102444800000, Date.now()),
      itinerary: sanitizeList(raw.itinerary, seen, function (x, s) {
        var title2 = str(x.title, 160); if (!title2) return null;
        return { id: safeId(x.id, s, "it"), date: dateOr(x.date), time: timeOr(x.time), endTime: timeOr(x.endTime),
          title: title2, type: oneOf(x.type, ITINERARY_TYPES, "Other"), location: str(x.location, 160),
          notes: str(x.notes, LIMITS.text), done: bool(x.done) };
      }),
      bookings: sanitizeList(raw.bookings, seen, function (x, s) {
        var provider = str(x.provider, 160); if (!provider) return null;
        /* Reversed booking dates (only reachable via import; the form
           rejects them) swap like reversed trip dates, instead of
           surviving and exporting as a one-hour calendar event. The
           start/end times keep their check-in/check-out roles. */
        var bStart = dateOr(x.startDate), bEnd = dateOr(x.endDate);
        if (bStart && bEnd && daysBetween(bStart, bEnd) < 0) {
          var bt = bStart; bStart = bEnd; bEnd = bt;
        }
        return { id: safeId(x.id, s, "bk"), type: oneOf(x.type, BOOKING_TYPES, "Other"), provider: provider,
          confirmation: str(x.confirmation, 80), startDate: bStart, startTime: timeOr(x.startTime),
          endDate: bEnd, endTime: timeOr(x.endTime), location: str(x.location, 200),
          cost: num(x.cost, 0, LIMITS.amount, 0),
          /* Missing/invalid currency falls back to the trip budget currency,
             never silently to USD on a EUR-budget trip. */
          currency: currency(x.currency, currency(budget.currency)),
          link: safeUrl(x.link), notes: str(x.notes, LIMITS.text) };
      }),
      documents: sanitizeList(raw.documents, seen, function (x, s) {
        var name = str(x.name, 160); if (!name) return null;
        return { id: safeId(x.id, s, "doc"), name: name, type: oneOf(x.type, DOCUMENT_TYPES, "Other"),
          reference: str(x.reference, 80), expiry: dateOr(x.expiry), fileName: str(x.fileName, 200),
          fileSize: Math.round(num(x.fileSize, 0, 1e12, 0)), notes: str(x.notes, LIMITS.text) };
      }),
      expenses: sanitizeList(raw.expenses, seen, function (x, s) {
        var desc = str(x.description, 160); if (!desc) return null;
        return { id: safeId(x.id, s, "ex"), date: dateOr(x.date), category: oneOf(x.category, CATEGORIES, "Other"),
          description: desc,
          /* Keep at least 3 decimals (totals round to the minor unit, so
             sub-minor amounts must survive), and more for 4-decimal
             currencies (e.g. CLF) that fixed 3 decimals truncated. */
          amount: (function () {
            var scale = Math.pow(10, Math.max(3,
              currencyExponent(currency(x.currency, currency(budget.currency)))));
            return Math.round(num(x.amount, 0, LIMITS.amount, 0) * scale) / scale;
          })(),
          currency: currency(x.currency, currency(budget.currency)),
          paidBy: str(x.paidBy, 60), notes: str(x.notes, 500),
          splitAmong: Array.isArray(x.splitAmong)
            ? dedupeNames(x.splitAmong.map(function (n) { return str(n, 60); }).filter(Boolean)).slice(0, 30) : [] };
      }),
      packing: sanitizeList(raw.packing, seen, function (x, s) {
        var name = str(x.name, 120); if (!name) return null;
        return { id: safeId(x.id, s, "pk"), name: name, category: str(x.category, 40) || "General",
          qty: Math.max(1, Math.round(num(x.qty, 1, LIMITS.qty, 1))), packed: bool(x.packed), essential: bool(x.essential) };
      }),
      places: sanitizeList(raw.places, seen, function (x, s) {
        var name = str(x.name, 160); if (!name) return null;
        var lat = num(x.lat, -90, 90, null), lng = num(x.lng, -180, 180, null);
        return { id: safeId(x.id, s, "pl"), name: name, area: str(x.area, 120),
          category: oneOf(x.category, PLACE_CATEGORIES, "Other"), priority: oneOf(x.priority, ["Must see", "Nice to see", "If time"], "Nice to see"),
          visited: bool(x.visited), lat: lat, lng: lng, notes: str(x.notes, LIMITS.text) };
      }),
      notesList: sanitizeList(raw.notesList, seen, function (x, s) {
        var title3 = str(x.title, 160); if (!title3) return null;
        return { id: safeId(x.id, s, "nt"), title: title3, body: str(x.body, 20000),
          pinned: bool(x.pinned), updatedAt: num(x.updatedAt, 0, 4102444800000, Date.now()) };
      })
    };
  }
  /* ---- Pro / support architecture ----
     The free app is complete and genuinely useful: every current feature is free.
     Pro entitlements are flags only until a verified license exists. A license key
     can be format-checked and stored (masked) locally, but format validity alone
     never grants Pro: plan becomes "pro" only when licenseStatus is "verified",
     which a future verification step (online or signed offline key) will set.
     No Pro checkout is configured; support is via the coffee (donate) icon
     linking to the official donate page. */
  var FREE_FEATURES = [
    { id: "trips", name: "Trips, itinerary, and bookings", description: "Day-by-day timeline, confirmation codes, document expiry warnings. Up to 200 trips and 2,000 items per list on this device." },
    { id: "expenses", name: "Expenses, budget, and packing", description: "Per-currency totals with your own exchange rates; six packing templates." },
    { id: "places-notes", name: "Places and offline notes", description: "Priorities, visited state, pinned notes, full search." },
    { id: "backup-export", name: "Backup, import, CSV/calendar export, print", description: "Your data stays yours, with no account and no lock-in." }
  ];
  var PRO_FEATURES = [
    { id: "advanced-reports", name: "Advanced budget reports", description: "Planned: spending trends, per-traveler splits, and printable report packs." },
    { id: "custom-templates", name: "Custom packing template library", description: "Planned: save, reuse, and share your own packing templates." },
    { id: "trip-sharing", name: "Trip sharing packs", description: "Planned: share a read-only trip summary with travel companions." },
    { id: "cloud-sync", name: "Optional encrypted sync", description: "Planned: end-to-end encrypted sync between your devices. Local use stays free and offline." }
  ];
  var LICENSE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; /* no I, L, O, 0, 1 */
  function licenseChecksum(body) {
    var sum = 0;
    for (var i = 0; i < body.length; i++) {
      sum = (sum + LICENSE_ALPHABET.indexOf(body[i]) * (i + 3)) % LICENSE_ALPHABET.length;
    }
    return LICENSE_ALPHABET[sum];
  }
  /* Format: TF1-XXXXX-XXXXX-XXXXX-C  (15 body chars + 1 checksum char) */
  function validateLicenseKey(key) {
    if (typeof key !== "string") return { valid: false, reason: "Enter a license key." };
    var normalized = key.trim().toUpperCase().replace(/[\s]/g, "");
    var m = normalized.match(/^TF1-([A-Z2-9]{5})-([A-Z2-9]{5})-([A-Z2-9]{5})-([A-Z2-9])$/);
    if (!m) {
      return { valid: false, reason: "Key format must look like TF1-XXXXX-XXXXX-XXXXX-C." };
    }
    var body = m[1] + m[2] + m[3];
    for (var i = 0; i < body.length; i++) {
      if (LICENSE_ALPHABET.indexOf(body[i]) < 0) {
        return { valid: false, reason: "Key contains characters that are never used (I, L, O, 0, 1). Check for typing mistakes." };
      }
    }
    if (licenseChecksum(body) !== m[4]) {
      return { valid: false, reason: "Key checksum does not match. Check the key for typing mistakes." };
    }
    return { valid: true, normalized: normalized, last4: body.slice(-4) };
  }
  function defaultProState() {
    return { plan: "free", licenseStatus: "none", licenseLast4: "", keySavedAt: null };
  }
  function sanitizePro(raw, trustVerified) {
    var pro = defaultProState();
    if (!isObj(raw)) return pro;
    pro.licenseStatus = oneOf(raw.licenseStatus, ["none", "pending-verification", "verified"], "none");
    pro.licenseLast4 = typeof raw.licenseLast4 === "string" && /^[A-Z2-9]{4}$/.test(raw.licenseLast4)
      ? raw.licenseLast4 : "";
    pro.keySavedAt = num(raw.keySavedAt, 0, 4102444800000, null);
    if (pro.licenseStatus !== "none" && !pro.licenseLast4) pro.licenseStatus = "none";
    /* Entitlement rule: Pro is granted only by a verified license, never by a
       stored flag or a format-valid key alone. An imported backup is untrusted:
       a "verified" claim inside it is downgraded to pending verification. */
    if (pro.licenseStatus === "verified" && !trustVerified) pro.licenseStatus = "pending-verification";
    pro.plan = pro.licenseStatus === "verified" ? "pro" : "free";
    return pro;
  }
  function entitlementsFor(settings) {
    /* Local settings only: they were already sanitized on load (imports are
       downgraded there), so a stored "verified" status is trusted here.
       Without this, a verified license could never grant Pro. */
    var pro = sanitizePro(settings && settings.pro, true);
    var flags = {};
    FREE_FEATURES.forEach(function (f) { flags[f.id] = true; });
    PRO_FEATURES.forEach(function (f) { flags[f.id] = pro.plan === "pro"; });
    return { plan: pro.plan, licenseStatus: pro.licenseStatus, flags: flags };
  }
  function emptyState() {
    return { version: VERSION, trips: [],
      settings: { homeCurrency: "USD", reduceMotion: false, seeded: false, pro: defaultProState() } };
  }
  /* Hostile-input boundary: anything imported or restored passes through here. Unknown fields are dropped. */
  function sanitizeState(raw, trustVerified) {
    var state = emptyState();
    if (!isObj(raw)) return state;
    var seen = Object.create(null);
    if (Array.isArray(raw.trips)) {
      for (var i = 0; i < raw.trips.length && state.trips.length < LIMITS.trips; i++) {
        var trip = sanitizeTrip(raw.trips[i], seen);
        if (trip) state.trips.push(trip);
      }
    }
    if (isObj(raw.settings)) {
      state.settings.homeCurrency = currency(raw.settings.homeCurrency);
      state.settings.reduceMotion = bool(raw.settings.reduceMotion);
      state.settings.seeded = bool(raw.settings.seeded);
      state.settings.pro = sanitizePro(raw.settings.pro, trustVerified);
    }
    return state;
  }
  /* One JSON.parse of the (up to 8 MB) backup text: the import preview
     needs the raw object for importLimitReport, and re-parsing the whole
     file a second time doubled peak memory on low-end phones. */
  var BACKUP_IMPORT_LIMIT_BYTES = 8 * 1024 * 1024;
  function utf8ByteLength(text) {
    return typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(text).length : text.length;
  }
  function parseImportDetailed(text) {
    /* The cap is on file bytes (what the picker checks), not UTF-16 code
       units: a backup full of multibyte text must not pass here and fail
       at the file picker, or the reverse. */
    if (typeof text !== "string" || utf8ByteLength(text) > BACKUP_IMPORT_LIMIT_BYTES)
      throw new Error("Backup file is missing or larger than 8 MB.");
    var raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error("Backup file is not valid JSON."); }
    if (!isObj(raw) || !Array.isArray(raw.trips)) throw new Error("Backup file does not contain TravelForge trips.");
    if (raw.app !== undefined && raw.app !== "TravelForge") throw new Error("That backup belongs to " + String(raw.app).slice(0, 60) + ", not TravelForge.");
    var rawVersion = typeof raw.version === "number" ? raw.version
      : (typeof raw.version === "string" && /^\d+(\.\d+)?$/.test(raw.version.trim())
        ? Number(raw.version) : NaN);
    if (rawVersion > VERSION) throw new Error("This backup was made by a newer TravelForge version (format " + raw.version + "). Update TravelForge before importing it.");
    var state = sanitizeState(raw);
    if (!state.trips.length && raw.trips.length) throw new Error("No valid trips were found in the backup file.");
    return { state: state, raw: raw };
  }
  function parseImport(text) { return parseImportDetailed(text).state; }
  /* What an import will silently drop must be shown in the preview before
     the user confirms: trips past the cap AND items past the per-list cap
     (a single list over the limit truncates even when trip count is fine). */
  var LIST_KEYS = ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"];
  function importLimitReport(raw, imported) {
    var report = { rawTrips: 0, droppedTrips: 0, truncatedLists: [], droppedItems: 0,
      invalidItems: 0, unknownFields: 0, clampedNumbers: 0 };
    var knownTop = { app: 1, version: 1, exportedAt: 1, trips: 1, settings: 1 };
    var knownTrip = { id: 1, title: 1, destination: 1, country: 1, startDate: 1, endDate: 1,
      timezone: 1, budget: 1, budgetAmount: 1, budgetCurrency: 1, rates: 1, travelers: 1,
      notes: 1, archived: 1, createdAt: 1, updatedAt: 1, itinerary: 1, bookings: 1,
      documents: 1, expenses: 1, packing: 1, places: 1, notesList: 1 };
    var knownItem = { id: 1, date: 1, time: 1, endTime: 1, title: 1, type: 1, location: 1,
      notes: 1, done: 1, provider: 1, confirmation: 1, startDate: 1, startTime: 1, endDate: 1,
      cost: 1, currency: 1, link: 1, name: 1, reference: 1, expiry: 1, fileName: 1,
      fileSize: 1, category: 1, description: 1, amount: 1, paidBy: 1, splitAmong: 1,
      qty: 1, packed: 1, essential: 1, lat: 1, lng: 1, priority: 1, visited: 1,
      body: 1, pinned: 1, updatedAt: 1 };
    var knownSettings = { homeCurrency: 1, reduceMotion: 1, seeded: 1, pro: 1 };
    function countUnknown(obj, known) {
      if (!isObj(obj)) return;
      Object.keys(obj).forEach(function (k) { if (!known[k]) report.unknownFields++; });
    }
    if (isObj(raw)) {
      countUnknown(raw, knownTop);
      countUnknown(raw.settings, knownSettings);
      if (Array.isArray(raw.trips)) raw.trips.forEach(function (t) {
        countUnknown(t, knownTrip);
        if (isObj(t)) LIST_KEYS.forEach(function (k) {
          if (Array.isArray(t[k])) t[k].forEach(function (item) { countUnknown(item, knownItem); });
        });
      });
    }
    /* Numbers outside their allowed range are clamped by sanitizing
       (for example an expense over the amount limit or a latitude past
       90); count them so the preview can say so instead of importing
       silently altered values. Only kept trips/items are counted. */
    function countClamped(v, min, max) {
      var n = typeof v === "number" ? v
        : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
      if (Number.isFinite(n) && (n < min || n > max)) report.clampedNumbers++;
    }
    if (isObj(raw) && isObj(raw.settings) && isObj(raw.settings.pro))
      countClamped(raw.settings.pro.keySavedAt, 0, 4102444800000);
    if (!isObj(raw) || !Array.isArray(raw.trips) || !imported) return report;
    report.rawTrips = raw.trips.length;
    report.droppedTrips = Math.max(0, raw.trips.length - imported.trips.length);
    var kept = 0;
    for (var i = 0; i < raw.trips.length && kept < imported.trips.length; i++) {
      var rawTrip = raw.trips[i];
      if (!isObj(rawTrip) || !str(rawTrip.title, 120)) continue; /* not a kept trip */
      var keptTrip = imported.trips[kept++];
      countClamped(isObj(rawTrip.budget) ? rawTrip.budget.amount
        : rawTrip.budgetAmount, 0, LIMITS.amount);
      countClamped(rawTrip.createdAt, 0, 4102444800000);
      countClamped(rawTrip.updatedAt, 0, 4102444800000);
      if (isObj(rawTrip.rates)) Object.keys(rawTrip.rates).slice(0, 60)
        .forEach(function (k) {
          if (/^[A-Z]{3}$/.test(k)) countClamped(rawTrip.rates[k], 0, 1e6);
        });
      var requiredField = { itinerary: ["title", 160], bookings: ["provider", 160],
        documents: ["name", 160], expenses: ["description", 160],
        packing: ["name", 120], places: ["name", 160], notesList: ["title", 160] };
      LIST_KEYS.forEach(function (k) {
        var keptItems = 0;
        if (Array.isArray(rawTrip[k])) rawTrip[k].forEach(function (item) {
          if (keptItems >= LIMITS.itemsPerList || !isObj(item) ||
              !str(item[requiredField[k][0]], requiredField[k][1])) return;
          keptItems++;
          if (k === "bookings") countClamped(item.cost, 0, LIMITS.amount);
          else if (k === "documents") countClamped(item.fileSize, 0, 1e12);
          else if (k === "expenses") countClamped(item.amount, 0, LIMITS.amount);
          else if (k === "packing") countClamped(item.qty, 1, LIMITS.qty);
          else if (k === "places") {
            countClamped(item.lat, -90, 90); countClamped(item.lng, -180, 180);
          } else if (k === "notesList")
            countClamped(item.updatedAt, 0, 4102444800000);
        });
      });
      LIST_KEYS.forEach(function (k) {
        var rawLen = Array.isArray(rawTrip[k]) ? rawTrip[k].length : 0;
        if (rawLen > LIMITS.itemsPerList) {
          report.truncatedLists.push({ trip: keptTrip.title, list: k,
            raw: rawLen, kept: keptTrip[k].length });
          report.droppedItems += rawLen - keptTrip[k].length;
        } else if (rawLen > keptTrip[k].length) {
          /* Unreadable items inside a kept trip are dropped by sanitizing;
             the preview must say so instead of importing silently. */
          report.invalidItems += rawLen - keptTrip[k].length;
        }
      });
    }
    return report;
  }

  function expenseSummary(trip) {
    var byCurrency = Object.create(null), byCategory = Object.create(null),
      byPayer = Object.create(null), converted = 0, unconverted = [];
    trip.expenses.forEach(function (e) {
      byCurrency[e.currency] = (byCurrency[e.currency] || 0) + e.amount;
      var key = e.category;
      byCategory[key] = byCategory[key] || Object.create(null);
      byCategory[key][e.currency] = (byCategory[key][e.currency] || 0) + e.amount;
      if (e.paidBy) {
        byPayer[e.paidBy] = byPayer[e.paidBy] || Object.create(null);
        byPayer[e.paidBy][e.currency] = (byPayer[e.paidBy][e.currency] || 0) + e.amount;
      }
      if (e.currency === trip.budgetCurrency) converted += e.amount;
      else if (trip.rates[e.currency] > 0) converted += e.amount * trip.rates[e.currency];
      else if (unconverted.indexOf(e.currency) < 0) unconverted.push(e.currency);
    });
    /* Round to each currency's own minor unit: 3-decimal currencies
       (KWD/BHD/OMR/...) keep their thousandths and 0-decimal ones
       (JPY/KRW/...) whole units; a fixed /100 silently ate fils. */
    Object.keys(byCurrency).forEach(function (k) { byCurrency[k] = roundMoney(byCurrency[k], k); });
    [byCategory, byPayer].forEach(function (group) {
      Object.keys(group).forEach(function (k) {
        Object.keys(group[k]).forEach(function (c) { group[k][c] = roundMoney(group[k][c], c); });
      });
    });
    converted = roundMoney(converted, trip.budgetCurrency);
    var budget = trip.budgetAmount;
    return {
      byCurrency: byCurrency, byCategory: byCategory, byPayer: byPayer, converted: converted,
      unconvertedCurrencies: unconverted, count: trip.expenses.length,
      budget: budget, budgetCurrency: trip.budgetCurrency,
      remaining: roundMoney(budget - converted, trip.budgetCurrency),
      percentUsed: budget > 0 ? Math.min(999, Math.round((converted / budget) * 1000) / 10) : null,
      overBudget: budget > 0 && converted > budget
    };
  }
  /* Equal split with exact cent allocation: shares always sum to the expense
     total (converted where a user rate exists). Remainder cents go to the
     first participants deterministically. Unconverted currencies keep their
     own per-currency balances and are never merged with an invented rate. */
  function currencyExponent(cur) {
    try {
      var c = currency(cur);
      return cachedFormatter("money:" + c, function () {
        return new Intl.NumberFormat("en-US", { style: "currency", currency: c });
      }).resolvedOptions().maximumFractionDigits;
    } catch (e) { return 2; }
  }
  function roundMoney(amount, cur) {
    var scale = Math.pow(10, currencyExponent(cur));
    return Math.round(amount * scale) / scale;
  }
  function splitCents(totalCents, names) {
    var base = Math.floor(totalCents / names.length);
    var rest = totalCents - base * names.length;
    var out = Object.create(null);
    names.forEach(function (n, i) { out[n] = (out[n] || 0) + base + (i < rest ? 1 : 0); });
    return out;
  }
  function expenseSplit(trip) {
    var balances = Object.create(null), balanceScale = Math.pow(10, currencyExponent(trip.budgetCurrency));
    var foreign = Object.create(null), foreignScales = Object.create(null);
    var people = Object.create(null);
    var unassigned = [];
    trip.travelers.forEach(function (n) { people[n] = true; });
    trip.expenses.forEach(function (e) {
      var participants = dedupeNames((e.splitAmong && e.splitAmong.length) ? e.splitAmong.slice()
        : (trip.travelers.length ? trip.travelers.slice() : (e.paidBy ? [e.paidBy] : [])));
      if (!e.paidBy) {
        /* A split expense with no payer must never read as "settled". */
        var splitIntent = (e.splitAmong && e.splitAmong.length > 0) || trip.travelers.length > 1;
        if (splitIntent && e.amount > 0) {
          unassigned.push({ description: e.description, amount: e.amount, currency: e.currency });
        }
        return;
      }
      if (!participants.length) return;
      participants.forEach(function (n) { people[n] = true; });
      people[e.paidBy] = true;
      var rate = e.currency === trip.budgetCurrency ? 1 : (trip.rates[e.currency] > 0 ? trip.rates[e.currency] : 0);
      var bucket = rate ? balances : (foreign[e.currency] = foreign[e.currency] || Object.create(null));
      var scale = rate ? balanceScale : Math.pow(10, currencyExponent(e.currency));
      if (!rate) foreignScales[e.currency] = scale;
      var totalCents = Math.round(e.amount * (rate || 1) * scale);
      var shares = splitCents(totalCents, participants);
      bucket[e.paidBy] = (bucket[e.paidBy] || 0) + totalCents;
      Object.keys(shares).forEach(function (n) { bucket[n] = (bucket[n] || 0) - shares[n]; });
    });
    function settle(bucket, scale) {
      var debtors = [], creditors = [], moves = [];
      Object.keys(bucket).forEach(function (n) {
        if (bucket[n] < 0) debtors.push({ name: n, cents: -bucket[n] });
        else if (bucket[n] > 0) creditors.push({ name: n, cents: bucket[n] });
      });
      debtors.sort(function (a, b) { return b.cents - a.cents || a.name.localeCompare(b.name); });
      creditors.sort(function (a, b) { return b.cents - a.cents || a.name.localeCompare(b.name); });
      var i = 0, j = 0;
      while (i < debtors.length && j < creditors.length) {
        var pay = Math.min(debtors[i].cents, creditors[j].cents);
        if (pay > 0) moves.push({ from: debtors[i].name, to: creditors[j].name, amount: pay / scale });
        debtors[i].cents -= pay; creditors[j].cents -= pay;
        if (!debtors[i].cents) i += 1;
        if (!creditors[j].cents) j += 1;
      }
      return moves;
    }
    var balanceList = Object.keys(people).sort().map(function (n) {
      return { name: n, balance: (balances[n] || 0) / balanceScale };
    });
    var foreignList = Object.keys(foreign).sort().map(function (cur) {
      return { currency: cur, settlements: settle(foreign[cur], foreignScales[cur] || 100),
        balances: Object.keys(foreign[cur]).sort().map(function (n) {
          return { name: n, balance: foreign[cur][n] / (foreignScales[cur] || 100) }; }) };
    });
    return { currency: trip.budgetCurrency, balances: balanceList,
      settlements: settle(balances, balanceScale), foreign: foreignList,
      unassigned: unassigned,
      hasSplit: balanceList.length > 1 || foreignList.length > 0 || unassigned.length > 0 };
  }
  function expenseReportText(trip) {
    var s = expenseSummary(trip), split = expenseSplit(trip);
    var lines = ["TravelForge expense report", trip.title,
      [trip.destination, trip.country].filter(Boolean).join(", "),
      (trip.startDate || "") + " to " + (trip.endDate || ""), ""];
    lines.push("Totals by currency:");
    Object.keys(s.byCurrency).sort().forEach(function (c) {
      lines.push("  " + c + ": " + formatMoney(s.byCurrency[c], c)); });
    if (!Object.keys(s.byCurrency).length) lines.push("  No expenses recorded.");
    lines.push("", "Totals by category:");
    Object.keys(s.byCategory).sort().forEach(function (cat) {
      lines.push("  " + cat + ": " + Object.keys(s.byCategory[cat]).sort().map(function (c) {
        return formatMoney(s.byCategory[cat][c], c); }).join(" + ")); });
    lines.push("", "Paid by:");
    Object.keys(s.byPayer).sort().forEach(function (n) {
      lines.push("  " + n + ": " + Object.keys(s.byPayer[n]).sort().map(function (c) {
        return formatMoney(s.byPayer[n][c], c); }).join(" + ")); });
    if (s.budget > 0) lines.push("", "Budget: " + formatMoney(s.converted, s.budgetCurrency) +
      " of " + formatMoney(s.budget, s.budgetCurrency) + " (" + s.percentUsed + "% used, " +
      formatMoney(s.remaining, s.budgetCurrency) + " remaining)");
    if (s.unconvertedCurrencies.length) lines.push("Not converted (no user exchange rate): " +
      s.unconvertedCurrencies.join(", "));
    if (split.hasSplit) {
      lines.push("", "Equal-split balances (" + split.currency + ", positive = should receive):");
      split.balances.forEach(function (b) { lines.push("  " + b.name + ": " + formatMoney(b.balance, split.currency)); });
      lines.push("Suggested settlements:");
      if (!split.settlements.length && !split.unassigned.length) lines.push("  Everyone is settled.");
      if (split.unassigned.length) {
        lines.push("  Not settled (no Paid by, excluded from settlements):");
        split.unassigned.forEach(function (u) {
          lines.push("    " + u.description + " (" + formatMoney(u.amount, u.currency) + ")");
        });
      }
      split.settlements.forEach(function (m) {
        lines.push("  " + m.from + " pays " + m.to + " " + formatMoney(m.amount, split.currency)); });
      split.foreign.forEach(function (f) {
        lines.push("Settlements in " + f.currency + " (not converted):");
        f.settlements.forEach(function (m) {
          lines.push("  " + m.from + " pays " + m.to + " " + formatMoney(m.amount, f.currency)); });
      });
    }
    lines.push("", "Expenses:");
    trip.expenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date); }).forEach(function (e) {
      lines.push("  " + (e.date || "No date") + "  " + e.description + "  " +
        formatMoney(e.amount, e.currency) + (e.paidBy ? "  paid by " + e.paidBy : "")); });
    lines.push("", "TravelForge by A.R.J");
    return lines.join("\n") + "\n";
  }
  function importPreview(state) {
    return state.trips.map(function (t) {
      return { title: t.title, destination: [t.destination, t.country].filter(Boolean).join(", "),
        startDate: t.startDate, endDate: t.endDate,
        counts: { itinerary: t.itinerary.length, bookings: t.bookings.length,
          documents: t.documents.length, expenses: t.expenses.length,
          packing: t.packing.length, places: t.places.length, notes: t.notesList.length } };
    });
  }
  function packingProgress(trip) {
    var total = trip.packing.length;
    var packed = trip.packing.filter(function (p) { return p.packed; }).length;
    var essentialMissing = trip.packing.filter(function (p) { return p.essential && !p.packed; }).length;
    return { total: total, packed: packed, essentialMissing: essentialMissing,
      percent: total ? Math.round((packed / total) * 100) : 0 };
  }
  function sortedItinerary(trip) {
    return trip.itinerary.slice().sort(function (a, b) {
      return (a.date + "T" + (a.time || "99:99")).localeCompare(b.date + "T" + (b.time || "99:99")) ||
        a.title.localeCompare(b.title);
    });
  }
  function itineraryByDay(trip) {
    var groups = [], map = {};
    sortedItinerary(trip).forEach(function (item) {
      var key = item.date || "No date";
      if (!map[key]) { map[key] = { date: key, items: [] }; groups.push(map[key]); }
      map[key].items.push(item);
    });
    return groups;
  }
  function minutesOf(t) { var p = t.split(":").map(Number); return p[0] * 60 + p[1]; }
  /* Absolute minute span; an end time at or before the start means the item
     runs overnight into the next day (for example a red-eye flight). */
  function itemSpan(item) {
    if (!item.date || !item.time) return null;
    var start = dayNumber(item.date) * 1440 + minutesOf(item.time);
    var end = item.endTime ? dayNumber(item.date) * 1440 + minutesOf(item.endTime) : start;
    if (item.endTime && end <= start) end += 1440;
    return { start: start, end: end, overnight: end - start > 0 && Math.floor(end / 1440) > dayNumber(item.date) };
  }
  function itineraryWarnings(trip) {
    var warnings = [];
    var allTimed = sortedItinerary(trip).map(function (i) { return { item: i, span: itemSpan(i) }; })
      .filter(function (x) { return x.span; })
      .sort(function (a, b) { return a.span.start - b.span.start; });
    var timed = allTimed.filter(function (x) { return x.item.endTime; });
    for (var i = 0; i < timed.length; i++) {
      for (var j = i + 1; j < timed.length; j++) {
        if (timed[j].span.start >= timed[i].span.end) break;
        if (warnings.length >= 50) break;
        warnings.push({ kind: "overlap", date: timed[i].item.date,
          a: timed[i].item.title, b: timed[j].item.title,
          message: "\u201C" + timed[i].item.title + "\u201D overlaps \u201C" + timed[j].item.title + "\u201D" });
      }
    }
    /* An end-less timed item inside another item's span is still a clash:
       it was previously skipped entirely because it has no end time. */
    sortedItinerary(trip).forEach(function (item) {
      if (warnings.length >= 50 || !item.date || !item.time || item.endTime) return;
      var point = dayNumber(item.date) * 1440 + minutesOf(item.time);
      timed.forEach(function (x) {
        if (warnings.length >= 50) return;
        if (x.span.start <= point && point < x.span.end) {
          warnings.push({ kind: "overlap", date: item.date,
            a: x.item.title, b: item.title,
            message: "\u201C" + x.item.title + "\u201D overlaps \u201C" + item.title + "\u201D" });
        }
      });
    });
    /* Successors include end-less timed items: a train with no end time
       20 minutes after a flight lands is still a tight transfer. Only
       items with an end time can be the predecessor (their end is known). */
    for (var k = 0; k < allTimed.length && warnings.length < 50; k++) {
      /* The tight predecessor is the item ending latest at or before this
         start, not merely the previous item by start time: an overlapping
         item in between must not hide a short transfer from an earlier one. */
      var prev = null;
      for (var m = 0; m < timed.length; m++) {
        if (timed[m].item !== allTimed[k].item &&
            timed[m].span.end <= allTimed[k].span.start &&
            (!prev || timed[m].span.end > prev.span.end)) prev = timed[m];
      }
      if (!prev) continue;
      var gap = allTimed[k].span.start - prev.span.end;
      if (gap < 45) {
        warnings.push({ kind: "tight", date: allTimed[k].item.date, gapMinutes: gap,
          a: prev.item.title, b: allTimed[k].item.title,
          message: "Only " + gap + " min between \u201C" + prev.item.title +
            "\u201D and \u201C" + allTimed[k].item.title + "\u201D \u2014 check transfer time" });
      }
    }
    sortedItinerary(trip).forEach(function (item) {
      if (warnings.length >= 50) return;
      if (item.date && trip.startDate && trip.endDate &&
          (item.date < trip.startDate || item.date > trip.endDate)) {
        warnings.push({ kind: "outside", date: item.date, a: item.title, b: "",
          message: "\u201C" + item.title + "\u201D is dated outside the trip dates" });
      }
    });
    return warnings;
  }
  function itineraryConflicts(trip) {
    return itineraryWarnings(trip).filter(function (w) { return w.kind === "overlap"; });
  }
  /* Wall-clock "HH:MM" now in a given IANA timezone. */
  function timeInTimeZone(tz, now) {
    var d = now ? new Date(now) : new Date();
    if (!isValidTimeZone(tz)) return d.toISOString().slice(11, 16);
    var fmt = cachedFormatter("time:" + tz, function () {
      return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23",
        hour: "2-digit", minute: "2-digit" });
    });
    var parts = fmt.formatToParts(d);
    var m = {};
    parts.forEach(function (p) { m[p.type] = p.value; });
    return (m.hour === "24" ? "00" : m.hour) + ":" + m.minute;
  }
  /* Today at the destination plus the next upcoming items, by destination clock. */
  function todayAndNext(trip, now) {
    var today = todayInTimeZone(trip.timezone, now);
    var nowTime = timeInTimeZone(trip.timezone, now);
    var items = sortedItinerary(trip);
    var nowAbs = dayNumber(today) * 1440 + minutesOf(nowTime);
    /* An overnight item that started yesterday and is still running after
       midnight belongs to today/next until it ends, not to yesterday. */
    function inProgress(i) {
      var span = i.endTime ? itemSpan(i) : null;
      return !!(span && span.start <= nowAbs && nowAbs < span.end);
    }
    var todayItems = items.filter(function (i) {
      return i.date === today || inProgress(i);
    });
    /* Items earlier today are not "next": compare the destination wall
       time. An item still running (including overnight) stays listed. */
    var upcoming = items.filter(function (i) {
      if (!i.date || i.done) return false;
      if (i.date < today) return inProgress(i);
      if (i.date > today || !i.time) return true;
      if (i.endTime) return i.endTime <= i.time || i.endTime > nowTime;
      return i.time >= nowTime;
    });
    return { today: today, todayItems: todayItems, next: upcoming.slice(0, 5),
      nextItem: upcoming[0] || null };
  }
  function bookingNights(booking) {
    var d = daysBetween(booking.startDate, booking.endDate);
    if (d === null || d < 0) return null;
    /* Same-day overnight booking (ends at or before its start time) spans
       one night, matching the calendar export. */
    if (d === 0 && booking.startTime && booking.endTime &&
        booking.endTime <= booking.startTime) return 1;
    return d;
  }
  function documentWarnings(trip) {
    var warnings = [];
    trip.documents.forEach(function (doc) {
      if (!doc.expiry) return;
      if (trip.endDate && doc.expiry < trip.endDate) {
        warnings.push({ id: doc.id, name: doc.name, expiry: doc.expiry,
          message: doc.name + " expires on " + doc.expiry + ", before the trip ends." });
      } else if (trip.endDate) {
        var margin = daysBetween(trip.endDate, doc.expiry);
        if (margin !== null && margin < 180 && (doc.type === "Passport" || doc.type === "Visa")) {
          warnings.push({ id: doc.id, name: doc.name, expiry: doc.expiry,
            message: doc.name + " expires " + margin + " days after the trip. Many destinations require 6 months of validity." });
        }
      }
    });
    return warnings;
  }
  function tripStatus(trip, now) {
    if (trip.archived) return "Archived";
    var phase = countdown(trip, now).phase;
    return phase === "past" ? "Past" : phase === "active" || phase === "today" ? "Active" : "Upcoming";
  }
  function searchTrips(state, query, statusFilter, now) {
    var q = str(query, 120).toLowerCase();
    function tripMatches(trip) {
      if (!q) return true;
      var fields = [trip.title, trip.destination, trip.country, trip.notes, trip.travelers.join(" ")];
      for (var i = 0; i < fields.length; i++) {
        if (fields[i] && fields[i].toLowerCase().indexOf(q) >= 0) return true;
      }
      var keys = ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"];
      var names = ["title", "name", "description", "provider", "location", "area", "confirmation",
        "reference", "notes", "body", "category", "type", "paidBy", "priority", "currency"];
      for (var k = 0; k < keys.length; k++) {
        var list = trip[keys[k]];
        for (var j = 0; j < list.length; j++) {
          var item = list[j];
          for (var f = 0; f < names.length; f++) {
            var v = item[names[f]];
            if (typeof v === "string" && v.toLowerCase().indexOf(q) >= 0) return true;
          }
          if (Array.isArray(item.splitAmong) &&
              item.splitAmong.join(" ").toLowerCase().indexOf(q) >= 0) return true;
        }
      }
      return false;
    }
    return state.trips.filter(function (trip) {
      if (statusFilter && statusFilter !== "All" && tripStatus(trip, now) !== statusFilter) return false;
      return tripMatches(trip);
    }).sort(function (a, b) {
      return (a.startDate || "9999").localeCompare(b.startDate || "9999") || a.title.localeCompare(b.title);
    });
  }
  function applyPackingTemplate(trip, templateName) {
    var rows = PACKING_TEMPLATES[templateName];
    if (!rows) return 0;
    var existing = Object.create(null);
    trip.packing.forEach(function (p) { existing[p.name.toLowerCase()] = true; });
    var added = 0;
    rows.forEach(function (r) {
      if (existing[r[0].toLowerCase()] || trip.packing.length >= LIMITS.itemsPerList) return;
      trip.packing.push({ id: makeId("pk"), name: r[0], category: r[1], qty: r[2], packed: false, essential: r[3] });
      added += 1;
    });
    return added;
  }
  function csvCell(v) {
    var s = String(v === null || v === undefined ? "" : v);
    /* Neutralize spreadsheet formula injection (including behind leading
       whitespace), but keep plain signed numbers as numbers. */
    var plainNumber = /^ *[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s);
    if (!plainNumber && /^[\s\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\uFEFF]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function expensesCsv(trip) {
    var lines = [["Date", "Category", "Description", "Amount", "Currency", "Paid by", "Split among", "Notes"].join(",")];
    trip.expenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date); }).forEach(function (e) {
      lines.push([e.date, e.category, e.description, e.amount.toFixed(currencyExponent(e.currency)), e.currency, e.paidBy,
        (e.splitAmong || []).join("; "), e.notes].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }
  function itineraryCsv(trip) {
    var lines = [["Date", "Time", "End", "Type", "Title", "Location", "Notes"].join(",")];
    sortedItinerary(trip).forEach(function (i) {
      lines.push([i.date, i.time, i.endTime, i.type, i.title, i.location, i.notes].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }
  function icsEscape(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  }
  function icsUtc(d) {
    return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  }
  function foldIcsLine(line) {
    /* RFC 5545: fold at 75 OCTETS (not characters), never splitting a
       multi-byte character; continuation lines start with one space. */
    function octetLen(cp) { return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4; }
    var out = [], cur = "", curBytes = 0;
    for (var i = 0; i < line.length;) {
      var cp = line.codePointAt(i);
      var ch = String.fromCodePoint(cp);
      var n = octetLen(cp);
      if (curBytes + n > 75) { out.push(cur); cur = " "; curBytes = 1; }
      cur += ch; curBytes += n; i += ch.length;
    }
    out.push(cur);
    return out;
  }
  function itineraryIcs(trip, stamp) {
    var dtstamp = icsUtc(stamp || new Date());
    var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//A.R.J//TravelForge//EN", "CALSCALE:GREGORIAN"];
    function pushEvent(uid, summary, date, time, endDate, endTime, location, description) {
      if (!date) return;
      lines.push("BEGIN:VEVENT", "UID:" + uid + "@travelforge", "DTSTAMP:" + dtstamp);
      if (time) {
        /* Convert destination wall time to a UTC instant: correct across DST
           in every calendar client, with no VTIMEZONE block required. */
        var startUtc = zonedTimeToUtc(date, time, trip.timezone);
        var eDate = endDate || date, eTime = endTime || time;
        /* Overnight: an end time at or before the start on the same day
           (or with no end date) means it ends the next day, e.g. a red-eye
           booking stored with endDate equal to its start date. */
        if ((!endDate || endDate === date) && endTime && endTime <= time) eDate = addDays(date, 1);
        var endUtc = zonedTimeToUtc(eDate, eTime, trip.timezone);
        if (endUtc <= startUtc) endUtc = new Date(startUtc.getTime() + 3600000);
        lines.push("DTSTART:" + icsUtc(startUtc), "DTEND:" + icsUtc(endUtc));
      } else {
        lines.push("DTSTART;VALUE=DATE:" + date.replace(/-/g, ""));
        /* DTEND for all-day events is exclusive: it must be the day AFTER
           the last day shown (e.g. the check-out date), or calendars omit
           that final day. */
        var last = endDate && endDate > date ? addDays(endDate, 1) : addDays(date, 1);
        lines.push("DTEND;VALUE=DATE:" + last.replace(/-/g, ""));
      }
      lines.push("SUMMARY:" + icsEscape(summary));
      if (location) lines.push("LOCATION:" + icsEscape(location));
      if (description) lines.push("DESCRIPTION:" + icsEscape(description));
      lines.push("END:VEVENT");
    }
    sortedItinerary(trip).forEach(function (item) {
      pushEvent(item.id, item.title, item.date, item.time, "", item.endTime, item.location, item.notes);
    });
    trip.bookings.forEach(function (b) {
      pushEvent(b.id, b.type + ": " + b.provider, b.startDate, b.startTime, b.endDate, b.endTime,
        b.location, b.notes);
    });
    lines.push("END:VCALENDAR");
    var folded = [];
    lines.forEach(function (l) { foldIcsLine(l).forEach(function (f) { folded.push(f); }); });
    return folded.join("\r\n") + "\r\n";
  }
  function exportState(state) {
    /* Compact JSON: pretty-printing multiplied backup size several-fold and
       could push a large backup past the import size limit. */
    return JSON.stringify({ app: "TravelForge", version: VERSION, exportedAt: new Date().toISOString(),
      trips: state.trips, settings: state.settings });
  }
  /* Export/import cap alignment: a maximum-size state serializes well past
     the import cap, so callers must warn instead of silently writing a
     backup this app would refuse to import back. */
  function backupExportInfo(state) {
    var text = exportState(state);
    var bytes = utf8ByteLength(text);
    return { text: text, bytes: bytes, limitBytes: BACKUP_IMPORT_LIMIT_BYTES,
      importable: bytes <= BACKUP_IMPORT_LIMIT_BYTES };
  }
  function validateTripInput(input) {
    if (!isObj(input)) input = {};
    var errors = [];
    if (!str(input.title, 120)) errors.push("Trip title is required.");
    if (input.startDate && !isValidDate(input.startDate)) errors.push("Start date is not a real calendar date.");
    if (input.endDate && !isValidDate(input.endDate)) errors.push("End date is not a real calendar date.");
    if (isValidDate(input.startDate) && isValidDate(input.endDate) && daysBetween(input.startDate, input.endDate) < 0) {
      errors.push("End date must be on or after the start date.");
    }
    if (input.timezone && !isValidTimeZone(input.timezone)) errors.push("Timezone must be a valid IANA name, for example Europe/Paris.");
    if (input.budgetAmount !== "" && input.budgetAmount !== undefined &&
        !(Number(input.budgetAmount) >= 0 && Number(input.budgetAmount) <= LIMITS.amount)) {
      errors.push("Budget must be between 0 and " + LIMITS.amount + ".");
    }
    return errors;
  }
  function sampleState(now) {
    var base = todayInTimeZone("UTC", now);
    var start = addDays(base, 24), end = addDays(base, 29);
    var state = emptyState();
    state.settings.seeded = true;
    var trip = sanitizeTrip({
      id: "trip-sample", title: "Sample: Lisbon long weekend", destination: "Lisbon", country: "Portugal",
      startDate: start, endDate: end, timezone: "Europe/Lisbon",
      budget: { amount: 900, currency: "EUR" }, rates: { USD: 0.92 },
      travelers: ["Alex"], notes: "Sample trip. Edit it or delete it and create your own.",
      itinerary: [
        { id: "it-1", date: start, time: "09:40", endTime: "12:05", title: "Flight to Lisbon", type: "Flight", location: "Airport", notes: "Arrive 2 hours early." },
        { id: "it-2", date: addDays(start, 1), time: "10:00", endTime: "13:00", title: "Alfama walk and castle", type: "Sight", location: "Alfama", notes: "" },
        { id: "it-3", date: addDays(start, 2), time: "19:30", endTime: "21:30", title: "Fado dinner", type: "Food", location: "Bairro Alto", notes: "Booked for 2." }
      ],
      bookings: [
        { id: "bk-1", type: "Hotel", provider: "Sample Hotel Central", confirmation: "SAMPLE-123", startDate: start, startTime: "15:00", endDate: end, endTime: "11:00", location: "Baixa, Lisbon", cost: 420, currency: "EUR", notes: "Breakfast included." }
      ],
      documents: [
        { id: "doc-1", name: "Passport", type: "Passport", reference: "Stored offline", expiry: addDays(base, 900), notes: "Keep a paper copy separate." }
      ],
      expenses: [
        { id: "ex-1", date: base, category: "Transport", description: "Flights", amount: 210, currency: "EUR", paidBy: "Alex" },
        { id: "ex-2", date: base, category: "Fees", description: "Travel insurance", amount: 38, currency: "USD", paidBy: "Alex" }
      ],
      packing: [],
      places: [
        { id: "pl-1", name: "Miradouro de Santa Catarina", area: "Chiado", category: "Sight", priority: "Must see", notes: "Sunset viewpoint." }
      ],
      notesList: [
        { id: "nt-1", title: "Offline checklist", body: "Download offline maps and the airline app before departure. Hotel address is in Bookings.", pinned: true }
      ]
    }, Object.create(null));
    applyPackingTemplate(trip, "City break");
    trip.packing[0].packed = true;
    state.trips.push(trip);
    return state;
  }

  var api = {
    VERSION: VERSION, LIMITS: LIMITS, CATEGORIES: CATEGORIES, BOOKING_TYPES: BOOKING_TYPES,
    ITINERARY_TYPES: ITINERARY_TYPES, DOCUMENT_TYPES: DOCUMENT_TYPES, PLACE_CATEGORIES: PLACE_CATEGORIES,
    PACKING_TEMPLATES: PACKING_TEMPLATES, makeId: makeId, str: str, isValidDate: isValidDate,
    isValidTime: isValidTime, isValidTimeZone: isValidTimeZone, todayInTimeZone: todayInTimeZone,
    addDays: addDays, daysBetween: daysBetween, tripDays: tripDays, countdown: countdown,
    currency: currency, formatMoney: formatMoney, safeUrl: safeUrl, emptyState: emptyState,
    sanitizeState: sanitizeState, sanitizeTrip: sanitizeTrip, parseImport: parseImport,
    parseImportDetailed: parseImportDetailed,
    importLimitReport: importLimitReport,
    expenseSummary: expenseSummary, packingProgress: packingProgress, sortedItinerary: sortedItinerary,
    itineraryByDay: itineraryByDay, itineraryConflicts: itineraryConflicts,
    itineraryWarnings: itineraryWarnings, itemSpan: itemSpan, todayAndNext: todayAndNext,
    zonedTimeToUtc: zonedTimeToUtc, maskSecret: maskSecret, expenseSplit: expenseSplit,
    expenseReportText: expenseReportText, currencyExponent: currencyExponent, importPreview: importPreview, bookingNights: bookingNights,
    documentWarnings: documentWarnings, tripStatus: tripStatus, searchTrips: searchTrips,
    applyPackingTemplate: applyPackingTemplate, expensesCsv: expensesCsv, itineraryCsv: itineraryCsv,
    itineraryIcs: itineraryIcs, exportState: exportState, backupExportInfo: backupExportInfo,
    BACKUP_IMPORT_LIMIT_BYTES: BACKUP_IMPORT_LIMIT_BYTES, validateTripInput: validateTripInput,
    sampleState: sampleState, FREE_FEATURES: FREE_FEATURES, PRO_FEATURES: PRO_FEATURES,
    validateLicenseKey: validateLicenseKey, defaultProState: defaultProState,
    sanitizePro: sanitizePro, entitlementsFor: entitlementsFor
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.TravelForgeCore = api;
})(typeof window !== "undefined" ? window : globalThis);
