# Changelog

Official downloads: https://github.com/ARJ-CODEX/travelforge/releases

All notable changes to TravelForge are recorded here. TravelForge is an installable offline app for Android and Windows by A.R.J (FORGE brand).

## [1.1.1] - 2026-12-17

- Back law: Back on the main screen and closing the desktop window now ask Stay or Exit first, with a clear warning when unsaved work or a running operation would be lost. Internal Back stays immediate unless a form has unsaved changes.

## Unreleased

## 1.1.0 - 2026-12-16

- Added a prominent Download section near the top of the README and guide with the current version, honest platform availability, official GitHub Releases link, install steps, checksum guidance, signing status, and changelog link.


- Added an opt-in contributor-credit policy for verified bug reporters, with consent, privacy, and anti-spam safeguards.
- Storage and overflow hardening: data changed in another tab is adopted
  instead of being overwritten by a stale tab, and hide/pagehide only writes
  when this tab actually changed something. Saved data that is valid JSON
  with the wrong shape is preserved and reported like other unreadable data,
  and is never overwritten if it cannot be preserved first. Destructive
  actions abort when the undo snapshot cannot be kept; a failed backup
  import rolls back to the previous data. Trip/item limits are enforced in
  the forms instead of silently truncating on reload, import previews warn
  about truncation, and oversized amounts are rejected instead of clamped.
  CSV export keeps plain negative numbers numeric while formulas stay
  neutralized. The offline cache tolerates missing binary icons, narrow
  screens cannot overflow horizontally, and a CI workflow runs syntax,
  manifest, and test checks.

- Reliability and depth pass: import now previews every trip in the backup and keeps current data as a restorable undo snapshot before replacing anything; deleting a trip, item, or all data is undoable; a failed save (full storage) is reported honestly and never followed by a false success message; unreadable saved data is preserved on-device instead of silently discarded. Confirmation codes and document references are masked by default with per-item Reveal. Itinerary gains overnight items, tight-transfer (under 45 min) and outside-trip-dates warnings, and a Today / next-event view by destination clock. Calendar export converts destination wall times to UTC (DST-correct everywhere), includes bookings, and folds lines per RFC 5545. Expenses gain equal splitting with exact minor-unit rounding, per-payer totals, suggested settlements, and a downloadable expense report. Search now also covers note bodies and all nested text fields.

- Usability pass for new users: first-launch welcome with three first steps and a clearly labeled sample trip; empty Dashboard/Trips/trip sections each show one primary action (with sample-trip, clear-search, and start-planning shortcuts where useful); trip creation requires only a title, with timezone/budget/travelers/notes under "More options"; required fields are marked with * in every form and forms state what is required; trip tabs show item counts; Back is hidden at the Dashboard root where it would be a dead control; phone menu button is labeled "Menu" and the drawer has a Close menu button; duplicate add buttons and empty totals/progress cards removed; "Export .ics" renamed to "Export calendar (.ics)"; Archive/Restore labels clarified; delete confirmations name the item; Guide gained a three-step summary and contents; sample-trip loading moved out of Settings into its own card.
- Fixed a budget data-loss bug found in visual testing: adding or editing any trip item re-sanitized the trip and silently reset its budget amount and currency. The sanitizer now accepts the stored flat budget fields as well as the nested form, with a regression test.
- Pro & support: clear in-app paid path with entitlement flags for planned Pro extras (advanced budget reports, custom packing templates, trip sharing packs, optional encrypted sync) while every current feature stays free. License-key entry validates format and checksum on-device and stores only the last 4 characters as pending verification; Pro activates only after verification, and imported backups cannot grant Pro. Sponsor links and the crypto payment gateway are honest placeholders — no invented wallet addresses, links, or checkout.
- Credits: A.R.J is the only author/owner credit; project page https://github.com/ARJ-CODEX/travelforge added to the README, user guide, in-app guide, sidebar, and Data view, and as repository/homepage metadata in the Android and Windows packages.

## 1.0.0

- Initial release: installable Android app (Capacitor shell, APK workflow) and Windows app (secure Electron shell, NSIS installer and portable executable workflow) sharing one offline interface implementation.
- Trips with destination-timezone countdown, day-grouped itinerary timeline with overlap conflict warnings, bookings with confirmation codes and nights, document metadata with passport/visa expiry warnings.
- Expenses by currency and category with budget tracking using only user-entered exchange rates; unconverted currencies are reported, never estimated.
- Packing checklists with six templates, quantities, essential flags, and progress.
- Places with priorities and optional coordinates; pinned offline notes.
- Search across all trip content; Upcoming / Active / Past / Archived filters.
- JSON backup export/import with strict hostile-file validation, CSV exports with formula-injection protection, `.ics` calendar export with trip timezone, print summary.
- Distinct route-rail menu and compass animation; Back/Close/Escape and Android/browser back; unsaved-change confirmation; keyboard access, visible focus, reduced-motion support.
- Distinct flat 2D icon fusing a strapped suitcase, a compass-dial front clasp, a dotted route, and a red location pin in FORGE glossy black, shiny gold, and vivid glossy red (no white or off-white, transparent outside the black frame, maskable safe zone) in SVG, PNG 192/512, maskable 512, Apple touch 180, and multi-size ICO; labelled framing proof under circle/squircle/rounded-square masks at 160/96/64/48/32 px.
- Complete user guide in GUIDE.md and inside the app; proprietary A.R.J license.
