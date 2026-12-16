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
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch (e) { return false; }
  }
  /* Calendar date "today" in a given IANA timezone, independent of the device timezone. */
  function todayInTimeZone(tz, now) {
    var d = now ? new Date(now) : new Date();
    if (!isValidTimeZone(tz)) return d.toISOString().slice(0, 10);
    var parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
    var m = {};
    parts.forEach(function (p) { m[p.type] = p.value; });
    return m.year + "-" + m.month + "-" + m.day;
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
    return { phase: "past", days: toEnd, label: "Completed" };
  }
  function currency(v, fallback) {
    var c = typeof v === "string" ? v.toUpperCase().trim() : "";
    return /^[A-Z]{3}$/.test(c) ? c : (fallback || "USD");
  }
  function formatMoney(amount, cur) {
    try {
      return new Intl.NumberFormat("en", { style: "currency", currency: currency(cur), maximumFractionDigits: 2 }).format(amount);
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
      ? raw.travelers.map(function (x) { return str(x, 60); }).filter(Boolean).slice(0, 30) : [];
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
        return { id: safeId(x.id, s, "bk"), type: oneOf(x.type, BOOKING_TYPES, "Other"), provider: provider,
          confirmation: str(x.confirmation, 80), startDate: dateOr(x.startDate), startTime: timeOr(x.startTime),
          endDate: dateOr(x.endDate), endTime: timeOr(x.endTime), location: str(x.location, 200),
          cost: num(x.cost, 0, LIMITS.amount, 0), currency: currency(x.currency),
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
          description: desc, amount: Math.round(num(x.amount, 0, LIMITS.amount, 0) * 100) / 100,
          currency: currency(x.currency), paidBy: str(x.paidBy, 60), notes: str(x.notes, 500) };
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
     No payment details, wallet addresses, or checkout exist in the app yet. */
  var FREE_FEATURES = [
    { id: "trips", name: "Unlimited trips, itinerary, and bookings", description: "Day-by-day timeline, confirmation codes, document expiry warnings." },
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
    var pro = sanitizePro(settings && settings.pro);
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
  function parseImport(text) {
    if (typeof text !== "string" || text.length > 20 * 1024 * 1024) throw new Error("Backup file is missing or larger than 20 MB.");
    var raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error("Backup file is not valid JSON."); }
    if (!isObj(raw) || !Array.isArray(raw.trips)) throw new Error("Backup file does not contain TravelForge trips.");
    var state = sanitizeState(raw);
    if (!state.trips.length && raw.trips.length) throw new Error("No valid trips were found in the backup file.");
    return state;
  }

  function expenseSummary(trip) {
    var byCurrency = {}, byCategory = {}, converted = 0, unconverted = [];
    trip.expenses.forEach(function (e) {
      byCurrency[e.currency] = (byCurrency[e.currency] || 0) + e.amount;
      var key = e.category;
      byCategory[key] = byCategory[key] || {};
      byCategory[key][e.currency] = (byCategory[key][e.currency] || 0) + e.amount;
      if (e.currency === trip.budgetCurrency) converted += e.amount;
      else if (trip.rates[e.currency] > 0) converted += e.amount * trip.rates[e.currency];
      else if (unconverted.indexOf(e.currency) < 0) unconverted.push(e.currency);
    });
    Object.keys(byCurrency).forEach(function (k) { byCurrency[k] = Math.round(byCurrency[k] * 100) / 100; });
    converted = Math.round(converted * 100) / 100;
    var budget = trip.budgetAmount;
    return {
      byCurrency: byCurrency, byCategory: byCategory, converted: converted,
      unconvertedCurrencies: unconverted, count: trip.expenses.length,
      budget: budget, budgetCurrency: trip.budgetCurrency,
      remaining: Math.round((budget - converted) * 100) / 100,
      percentUsed: budget > 0 ? Math.min(999, Math.round((converted / budget) * 1000) / 10) : null,
      overBudget: budget > 0 && converted > budget
    };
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
  function itineraryConflicts(trip) {
    var conflicts = [], items = sortedItinerary(trip).filter(function (i) { return i.date && i.time && i.endTime && i.endTime > i.time; });
    for (var i = 0; i < items.length; i++) {
      for (var j = i + 1; j < items.length; j++) {
        if (items[i].date !== items[j].date) break;
        if (items[i].time < items[j].endTime && items[j].time < items[i].endTime) {
          conflicts.push({ date: items[i].date, a: items[i].title, b: items[j].title });
        }
      }
    }
    return conflicts;
  }
  function bookingNights(booking) {
    var d = daysBetween(booking.startDate, booking.endDate);
    return d === null || d < 0 ? null : d;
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
    return state.trips.filter(function (trip) {
      if (statusFilter && statusFilter !== "All" && tripStatus(trip, now) !== statusFilter) return false;
      if (!q) return true;
      var hay = [trip.title, trip.destination, trip.country, trip.notes, trip.travelers.join(" ")];
      ["itinerary", "bookings", "documents", "expenses", "packing", "places", "notesList"].forEach(function (key) {
        trip[key].forEach(function (item) {
          hay.push(item.title || item.name || item.description || item.provider || "");
          hay.push(item.location || item.area || item.confirmation || item.reference || "");
        });
      });
      return hay.join(" ").toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {
      return (a.startDate || "9999").localeCompare(b.startDate || "9999") || a.title.localeCompare(b.title);
    });
  }
  function applyPackingTemplate(trip, templateName) {
    var rows = PACKING_TEMPLATES[templateName];
    if (!rows) return 0;
    var existing = {};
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
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; /* neutralize spreadsheet formula injection */
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function expensesCsv(trip) {
    var lines = [["Date", "Category", "Description", "Amount", "Currency", "Paid by", "Notes"].join(",")];
    trip.expenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date); }).forEach(function (e) {
      lines.push([e.date, e.category, e.description, e.amount.toFixed(2), e.currency, e.paidBy, e.notes].map(csvCell).join(","));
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
  function itineraryIcs(trip, stamp) {
    var dtstamp = (stamp || new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//A.R.J//TravelForge//EN", "CALSCALE:GREGORIAN"];
    sortedItinerary(trip).forEach(function (item) {
      if (!item.date) return;
      lines.push("BEGIN:VEVENT", "UID:" + item.id + "@travelforge", "DTSTAMP:" + dtstamp);
      if (item.time) {
        lines.push("DTSTART;TZID=" + trip.timezone + ":" + item.date.replace(/-/g, "") + "T" + item.time.replace(":", "") + "00");
        var endTime = item.endTime && item.endTime > item.time ? item.endTime : item.time;
        lines.push("DTEND;TZID=" + trip.timezone + ":" + item.date.replace(/-/g, "") + "T" + endTime.replace(":", "") + "00");
      } else {
        lines.push("DTSTART;VALUE=DATE:" + item.date.replace(/-/g, ""));
        lines.push("DTEND;VALUE=DATE:" + addDays(item.date, 1).replace(/-/g, ""));
      }
      lines.push("SUMMARY:" + icsEscape(item.title));
      if (item.location) lines.push("LOCATION:" + icsEscape(item.location));
      if (item.notes) lines.push("DESCRIPTION:" + icsEscape(item.notes));
      lines.push("END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  }
  function exportState(state) {
    return JSON.stringify({ app: "TravelForge", version: VERSION, exportedAt: new Date().toISOString(),
      trips: state.trips, settings: state.settings }, null, 2);
  }
  function validateTripInput(input) {
    var errors = [];
    if (!str(input.title, 120)) errors.push("Trip title is required.");
    if (input.startDate && !isValidDate(input.startDate)) errors.push("Start date is not a real calendar date.");
    if (input.endDate && !isValidDate(input.endDate)) errors.push("End date is not a real calendar date.");
    if (isValidDate(input.startDate) && isValidDate(input.endDate) && daysBetween(input.startDate, input.endDate) < 0) {
      errors.push("End date must be on or after the start date.");
    }
    if (input.timezone && !isValidTimeZone(input.timezone)) errors.push("Timezone must be a valid IANA name, for example Europe/Paris.");
    if (input.budgetAmount !== "" && input.budgetAmount !== undefined && !(Number(input.budgetAmount) >= 0)) {
      errors.push("Budget must be zero or more.");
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
    expenseSummary: expenseSummary, packingProgress: packingProgress, sortedItinerary: sortedItinerary,
    itineraryByDay: itineraryByDay, itineraryConflicts: itineraryConflicts, bookingNights: bookingNights,
    documentWarnings: documentWarnings, tripStatus: tripStatus, searchTrips: searchTrips,
    applyPackingTemplate: applyPackingTemplate, expensesCsv: expensesCsv, itineraryCsv: itineraryCsv,
    itineraryIcs: itineraryIcs, exportState: exportState, validateTripInput: validateTripInput,
    sampleState: sampleState, FREE_FEATURES: FREE_FEATURES, PRO_FEATURES: PRO_FEATURES,
    validateLicenseKey: validateLicenseKey, defaultProState: defaultProState,
    sanitizePro: sanitizePro, entitlementsFor: entitlementsFor
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.TravelForgeCore = api;
})(typeof window !== "undefined" ? window : globalThis);
