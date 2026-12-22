# TravelForge Lessons Learned

Decisions, bugs avoided, tests, and reusable patterns from building TravelForge 1.0.0 (installable Android and Windows app by A.R.J, FORGE brand).

## Decisions

- Installable first: Android APK and Windows installer/portable are the product. The shared interface implementation exists only to serve both shells; documentation presents installation, not a website.
- One pure core (`core.js`) holds all calculations and validation with no DOM access, so Node tests exercise the exact code the apps run.
- Date-only values are calendar dates, not instants: all arithmetic in UTC, countdown resolved in the destination IANA timezone. This removes a whole class of DST and device-timezone bugs.
- Money conversion uses only user-entered rates. Competitors silently convert; a wrong invented rate is worse than an honest "not converted" list.
- Documents are metadata only. Storing file contents in local storage would hit quotas, complicate backup safety, and create a false sense of document custody.
- No dependencies at runtime: startup, bundle size, battery, and supply-chain risk stay minimal in both shells.

## Bugs and traps found during development

- Search re-rendering loses input focus; the trips search restores focus and caret position after render.
- Browser/Android back while a modal is open must close the modal, not leave the view; the popstate handler re-pushes state and routes through the unsaved-change confirmation.
- Editing a trip must not renumber child item ids; the trip form preserves child lists verbatim and only sanitizes trip-level fields.
- Sanitizing a whole trip during item edits can regenerate ids if the seen-set is incomplete; the seen-set is built from every trip and every list, excluding only the item being edited.
- CSV exports need formula-injection neutralization, not just quoting.
- Maskable icons need a separate full-bleed variant; reusing the transparent framed icon lets launchers crop the frame border unevenly.

## Tests

- Node test suite (`tests/travelforge.test.mjs`): date/timezone/countdown correctness including DST boundaries, hostile import sanitization (script text, prototype pollution, impossible dates, unsafe links, oversized data), expense conversion and budget math, packing templates, itinerary conflicts, document warnings, search/filter, CSV/ICS export safety, large-workload performance, and static checks of manifest, icons, CSP, brand rules, desktop lockdown, Android config, and workflows.
- Chromium checks (`tests/browser-check.mjs`): real browser engine at desktop and phone sizes, console error capture, horizontal-overflow check, primary workflows (create trip, add itinerary/expense/packing, search, guide, data), Escape/back behavior, screenshots.
- Icon framing proof rendered under circle/squircle/rounded-square masks at multiple sizes, plus pixel checks for white and transparency. A single bold fusion silhouette (suitcase + compass clasp + route + location pin) stays readable at 32 px where a detailed standalone compass did not distinguish the app; premultiplied resizing prevents Lanczos ringing from inventing white fringe pixels at the transparent frame edge.

## Usability audit (new-user pass)

- A silently seeded sample trip reads as real data. First run now shows a welcome (three steps, Create your first trip as the single primary action, Explore the sample trip secondary, dismissible) only while the seeded sample is the sole trip; creating a trip or deleting the sample ends first-run state with no new schema field.
- A Back button that does nothing at the root teaches users to distrust navigation. Back is rendered only when a previous view exists; the guide wording was updated to match.
- Duplicate primary actions (toolbar add button plus empty-state add button, empty totals/progress cards above empty states) create hesitation. Empty sections now show exactly one primary action; export/print/unpack controls appear or enable only when they can act.
- An 11-field first form hides the fact that only the title is required. Optional trip fields moved under a "More options" disclosure (opened automatically when editing), required fields carry a * marker plus a one-line form intro, and currency/timezone fields carry examples.
- Tab counts, named delete confirmations, a labeled Menu button with an explicit Close menu, focus retention after checkbox toggles, and a guide contents list remove hidden-control guesswork on phones.
- Credits law: A.R.J is the only name credited anywhere; the repository URL https://github.com/ARJ-CODEX/travelforge belongs in README, guide (file and in-app), sidebar/Data footer, and package repository/homepage metadata — verified by tests.

- Screenshot review caught a real data-loss bug the unit tests missed: item edits re-sanitize the whole trip, and the sanitizer read only the nested `budget` object while stored trips carry flat `budgetAmount`/`budgetCurrency`, so every item edit wiped the budget. Sanitizers must round-trip their own output; a regression test now asserts sanitize(sanitize(trip)) preserves the budget.

## Pro / support architecture

- Monetization must never make the free app feel crippled: all shipped features are free entitlements, Pro flags cover only planned extras, and the Pro & support view states this plainly.
- A license key is validated in layers: format + checksum on-device, masked storage (last 4 only), status `pending-verification`, and plan `pro` only when status is `verified`. Format validity, a stored flag, or an imported backup claiming "verified" never grants Pro (imports are downgraded to pending).
- Sponsor and crypto payment stay placeholders until the owner publishes real links/addresses: the app warns users not to pay any address not listed on the official repository page. No fake checkout, prices, or wallet addresses.

## Reusable patterns for later FORGE apps

- Pure core + thin UI + hostile-input sanitizer at every storage/import boundary.
- Route-rail style distinct menus: each app gets a menu metaphor tied to its purpose while keeping Back/Close/Escape behavior identical.
- Modal forms with dirty tracking and a discard confirmation, shared across all CRUD.
- Shell templates: Capacitor Android with https scheme and back-button listener; Electron with sandbox, context isolation, single instance, navigation lock, NSIS + portable.
- Record research before building, and lessons after; verify competitor paywalled features that can be free locally.

## Reliability/stress pass (MiniMax hypotheses verified against code)

- A backup the app itself exported could exceed its own import size limit at maximum volume: exports are now compact JSON, the import cap is 8 MB (counted in file bytes), and exporting a backup larger than that cap warns first instead of silently writing a file the app would refuse to import back. Local storage quotas still bound real data far below the structural caps, so failed saves are reported honestly and never followed by a false success toast.
- Restore/delete safety: import previews every trip and keeps current data as a restorable undo snapshot before replacing anything; trip/item/all-data deletion is undoable; unreadable saved data is preserved under a separate key instead of silently reseeded.
- Calendar export without a VTIMEZONE block is unreliable across clients: destination wall times are converted to UTC instants (DST-correct, overnight-aware), bookings are included, and lines fold per RFC 5545.
- Expense splitting must respect each currency's minor unit (whole yen for JPY): remainder units are allocated deterministically so shares sum exactly; unconverted currencies keep separate settlements.
- Heavy-volume rendering: cache Intl formatters, debounce persistence for rapid toggles (flushed on hide/pagehide), cap itinerary warnings, and search field-by-field with early exit instead of joining megabytes of text.

## Contributor credit policy

- Verified bug reporters may opt in to public credit by chosen display name and GitHub profile.
- Never publish contributor credit without both verification and explicit consent; anonymous and pseudonymous reporting must remain available.
- Keep private data, secrets, and sensitive security details out of public reports and contributor entries.
- Credit is recognition only and does not change A.R.J ownership, copyright, licensing, payment, or decision authority.

## Back law (2026-12-17)

- Root-exit prompt was missing: Android Back / desktop close exited silently (TravelForge trapped the user at root instead). This repository's Android build is the Capacitor project under `mobile/` (the `android/` project is generated in CI, then patched by `mobile/scripts/patch-android.mjs`); `app.js` handles both the Capacitor `backButton` listener and `window.__arjBack()` delegation, and the web layer asks Stay/Exit at root, with stronger wording for unsaved data or running operations. Desktop close asks through `window.__arjRequestExit()`.
- Lesson: verify which native shell actually ships before trusting framework back handlers; test root Back, dirty-form Back, and window close on a real device/desktop before release.

## Permanent-test audit 2026-12-17 (group A, Android early)

- Evidence grading is mandatory: mock/unit = E1, real Chromium/dex/APK
  tools = E2, packaged artifact = E3, real phone/hardware = E4. This audit
  reached E2 (real Chromium overflow/CSP/focus/Back checks, real
  aapt2/dexdump on the staged APK); real-phone install/launch/Back/icon
  framing is still E4-untested and must be stated upfront.
- Added `tests/permanent-tests.test.mjs` (10 tests): strict CSP with no
  `unsafe-inline`, no inline style attributes or injected `<style>`
  (dynamic widths via CSSOM only — the GameBoostForge 100%-bar trap),
  root Back Stay/Exit + Escape + single-dialog guard + focus restore,
  maskable icon opaque full-bleed verified from real PNG pixels,
  overflow guards, timer cleanup (no `unref`), service-worker precache
  completeness, corrupt-data/busy guards, hostile core inputs.
- Android shell: added adaptive-icon layers (foreground artwork fitted
  inside the 66/108 safe circle), round icons for every density, and
  `android:roundIcon`; removed the unused INTERNET permission (the app
  makes no network requests; external links open in the browser).
  Dex completeness re-verified: 7 classes including anonymous `$1`-`$4`
  and `ArjBridge` (the HabitForge crash lesson).
- Fixed: no document-level horizontal-overflow guard; added `overflow-x:clip` on `html,body`. Maskable already opaque full-bleed. SW cache bumped.
