# TravelForge

**Offline trip planner for Android and Windows, by A.R.J.**

Repository: https://github.com/ARJ-CODEX/travelforge

TravelForge is an installable, offline trip-planning app for **Android** and **Windows** by **A.R.J**, published under the **FORGE** brand. It is an app you install on your phone or computer — not a website, and it needs no account, server, or connection.

On first launch a short welcome explains the three first steps and a labeled sample trip lets you explore safely. Creating a trip requires only a title; dates, budget, timezone, travelers, and notes are optional and can be added later.

Plan the whole journey in one place: day-by-day itinerary timeline, bookings with confirmation codes, document metadata with expiry warnings, expenses by currency and category against a budget, packing checklists with templates, saved places, and offline notes. Everything stays on your device.

<!-- download-status:start -->
## Download

**Current version:** 1.1.3 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/travelforge/releases) (tag `v1.1.3`)

Version 1.1.3 is a native Android release by A.R.J. Download `TravelForge-1.1.3-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee (donate) icon in the app or the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside TravelForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Install

### Android (APK)

1. Download `TravelForge-Android-APK` (the `.apk` file) from the build artifacts or release provided by the owner.
2. Open the APK on your phone. If Android asks, allow installation from the app you downloaded it with (for example your browser or file manager).
3. Tap **Install**, then open TravelForge from the home screen. The suitcase-and-compass icon, with its dotted route and red location pin, remains complete under circle, squircle, and rounded-square launcher masks.
4. TravelForge works fully offline after installation.

The CI workflow builds an unsigned debug test APK (with SHA256SUMS) only; the signed release APK above is built and published by A.R.J with the owner signing key, which is never stored in this repository.

### Windows (installer or portable)

1. Download the Windows build provided by the owner.
2. **Installer:** run `TravelForge-Setup-<version>-x64.exe`, choose the installation folder, and finish. Shortcuts are created on the desktop and Start menu.
3. **Portable:** run `TravelForge-Portable-<version>-x64.exe` directly — no installation, suitable for a USB drive.
4. Unsigned builds may show a Windows SmartScreen warning. Only install builds obtained from the owner.

Your trips are stored locally per device. Export a backup from **Data & settings** before uninstalling or changing devices.

## Features

- **Trips and countdown** — destination timezone (IANA) drives a correct countdown and calendar export wherever your device is.
- **Itinerary timeline** — day-grouped, time-ordered items with done states, overlap / tight-transfer (under 45 min) / outside-trip-dates warnings, overnight items (end time at or before start = next day), and a Today / next-event view by destination clock; export itinerary + bookings as `.ics` calendar (destination wall times converted to UTC, correct across DST) or CSV.
- **Bookings** — flights, hotels, trains, cars, tours with confirmation codes (masked by default, tap Reveal), check-in/out, nights, cost, and secure https links. Document references are masked the same way.
- **Documents (metadata only)** — passport/visa/ticket expiry tracking with validity warnings. Files are never uploaded or copied.
- **Expenses, budget, and splitting** — per-currency, per-category, and per-payer totals; equal-split balances and suggested settlements with exact minor-unit rounding (whole yen for JPY, and so on); a downloadable expense report. Conversion uses only exchange rates you enter; currencies without a rate keep separate balances, never an invented rate.
- **Packing** — City break, Beach, Business, Winter, Camping, and Family templates; quantities, essential flags, progress.
- **Places and offline notes** — priorities, visited state, optional coordinates, pinned notes.
- **Search and filters** — across trips and every nested item; filter Upcoming / Active / Past / Archived.
- **Backup, import, export, print** — full JSON backup; import shows a preview of every trip in the file and keeps your current data as an undo snapshot before replacing anything (delete trip/item/all are undoable too); strict hostile-file validation, CSV exports with spreadsheet formula-injection protection, expense report, clean print summary.
- **Clear first run** — welcome with three first steps, labeled sample trip, one primary action per empty state, required fields marked, optional trip details under "More options", item counts on trip tabs.
- **Navigation and accessibility** — Back (shown whenever a previous view exists)/Close/Escape and Android/browser back, unsaved-change confirmation, keyboard support, visible focus, reduced-motion support, large touch targets.
- **Private by design** — no account, tracking, advertising, or network sync. Data stays on the device.
- **Free and complete; Pro planned** — every current feature is free with no time limit, up to 200 trips and 2,000 items per list on the device. The **Pro & support** view shows the current plan, planned Pro extras (advanced reports, custom packing templates, trip sharing, optional encrypted sync), and license-key entry with on-device format/checksum validation (only the last 4 characters are stored; Pro activates only after verification). To support A.R.J, use the coffee (donate) icon in the app or the official donate page: https://arj-donate.pages.dev — only trust donation details on that official page.

## Build from source

The Android and Windows apps share one interface implementation; the deliverables are the installable apps.

```sh
# Tests (no dependencies)
node --test tests/*.test.mjs

# Android APK (requires Node 22, Java 21, Android SDK)
# The android/ project is generated, not committed: create it first, sync,
# then apply the TravelForge Android patch (permissions, backup rules,
# version stamps) exactly as CI does.
cd mobile && npm ci && node scripts/stage-web.mjs
[ -d android ] || npx cap add android
npx cap sync android && node scripts/patch-android.mjs
cd android && ./gradlew assembleDebug

# Windows installer + portable (requires Node 22, run on Windows)
cd desktop && npm ci && npm run dist:win
```

GitHub Actions workflows in `.github/workflows/` build the Android APK (`android.yml`) and the Windows installer + portable executable (`windows.yml`) on demand and on version tags.

## Documentation

- [GUIDE.md](GUIDE.md) — complete user guide (also inside the app under **Guide**).
- [CHANGELOG.md](CHANGELOG.md) — release history.
- [docs/RESEARCH.md](docs/RESEARCH.md) — standards, competitor, and platform research.
- [docs/LESSONS_LEARNED.md](docs/LESSONS_LEARNED.md) — decisions, bugs, tests, and reusable lessons.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.

## License

Proprietary. Copyright (c) A.R.J. All rights reserved. See [LICENSE](LICENSE).
