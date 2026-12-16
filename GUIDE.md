# TravelForge User Guide

TravelForge by A.R.J is an installable offline trip planner for Android and Windows, published under the FORGE brand. This guide is also available inside the app under **Guide**. Project page: https://github.com/ARJ-CODEX/travelforge

<!-- download-status:start -->
## Download

**Current version:** 1.0.0 (development version on `main`)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/travelforge/releases)

No GitHub Release has been published for this app yet, so there is no official installer to download from that page today. The link is kept here so the first official release is easy to find.

| Platform | Availability | Install |
| --- | --- | --- |
| Android | APK build configured; not published as a GitHub Release | When published, download the official APK, open it, and allow installation from that source if Android asks. |
| Windows | NSIS installer and portable builds configured; not published as a GitHub Release | When published, run the installer or portable executable from the official release. |
| Linux | No dedicated Linux package | No Linux installer is currently offered; do not use unofficial packages claiming to be this app. |

### Verify before installing

- Download only from the official GitHub Releases page above.
- When release assets are published, verify the SHA-256 checksum if a checksum file is provided with that release. No checksum is claimed here for an unpublished or older asset.
- Android release signing and Windows code signing require owner signing material. Until a release explicitly states otherwise, treat Android builds as debug-signed or unsigned and Windows builds as unsigned; operating-system warnings may appear.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## 1. Install TravelForge

### Android

1. Download the TravelForge APK provided by the owner.
2. Open the APK. If Android asks, allow installation from the source you downloaded it from.
3. Tap **Install** and open TravelForge from the home screen.

### Windows

1. **Installer:** run `TravelForge-Setup-<version>-x64.exe` and follow the setup steps. Desktop and Start menu shortcuts are created.
2. **Portable:** run `TravelForge-Portable-<version>-x64.exe` directly, with no installation.

Unsigned builds may show an Android install-source prompt or a Windows SmartScreen warning. Only install builds obtained from the owner. After installation, TravelForge works fully offline; no account is required.

## 2. First launch and creating a trip

On first launch, TravelForge shows a short welcome with three first steps and includes a labeled sample trip (**Sample: Lisbon long weekend**) so you can explore safely. Choose **Create your first trip** to start your own, **Explore the sample trip** to look around first, or **Hide this welcome** to dismiss it. Edit or delete the sample freely; it is never mixed with your own data.

To create a trip, choose **New trip** (at the top of any view, or in **Trips**). **Only the title is required** — fields marked with `*` are the required ones in every form. Destination and dates are on the first screen; timezone, budget, exchange rates, travelers, and notes are under **More options**, so the first form stays short. The destination timezone (an IANA name such as `Europe/Lisbon` or `America/New_York`) makes the countdown and calendar export correct even when your device is in another timezone, and it defaults to your device timezone. Everything can be changed later with **Edit trip**.

A new trip opens on its **Overview** with three suggested first steps: add an itinerary item, add a booking, and start the packing list. The number next to each trip tab (for example **Itinerary (3)**) shows how many items it contains. Empty sections show one clear primary action, such as **Add booking**, instead of a blank screen.

## 3. Itinerary timeline

In a trip, open **Itinerary** to add flights, stays, transport, sights, meals, activities, and free time with dates and start/end times. Items are grouped by day in time order on a route timeline. Overlapping timed items, tight transfers (less than 45 minutes between items), and items dated outside the trip dates are flagged on the Itinerary and Overview tabs. An end time at or before the start time means the item runs overnight into the next day, for example a red-eye flight; it is shown with (+1 day). The Overview shows Today at the destination and the next upcoming items by the destination clock, and the Dashboard shows the next event. Tick items done as you complete them. Export the itinerary and bookings as a calendar (`.ics`) file — destination wall times are converted to UTC instants, so they are correct across daylight-saving changes in every calendar app — or as CSV from **Data & settings**.

## 4. Bookings

**Bookings** store type, provider, confirmation code, check-in/check-out dates and times, location, cost and currency, notes, and an optional secure (`https`) link. Confirmation codes and document references are masked by default (only the last 4 characters show); tap **Reveal** to see the full code for this session, **Hide** to mask it again. Hotel stays show the number of nights. Everything is available offline, for example at the airport or hotel desk.

## 5. Documents

**Documents** store metadata only: name, type, reference, expiry date, and the original file name and size. TravelForge does not upload, copy, or read your document files. Warnings appear when a document expires before the trip ends, and when a passport or visa expires within 180 days after the trip, because many destinations require six months of validity. Avoid storing full document numbers unless you need them offline.

## 6. Expenses and budget

Record each expense with date, category (Transport, Lodging, Food, Activities, Shopping, Fees, Health, Other), amount, currency, who paid, and notes. Totals are shown per currency and per category. To compare spending with the trip budget, open **Edit trip** and enter your own exchange rates to the budget currency, for example `USD=0.92, GBP=1.17` when the budget currency is EUR. TravelForge never invents a rate: currencies without a rate are listed as not converted instead of being included incorrectly. Add who paid each expense, and optionally who it splits among (comma separated; empty means all travelers equally). The Expenses tab shows equal-split balances and suggested settlements (who pays whom), with exact rounding to each currency's smallest unit. Currencies without an exchange rate keep their own separate settlements. Export expenses as CSV or download a full **Expense report** (totals, categories, payers, balances, settlements) from the Expenses tab or Data & settings.

## 7. Packing checklists

Apply a template — City break, Beach, Business, Winter, Camping, or Family — then add your own items with category, quantity, and an essential flag. Applying a template again does not duplicate items. Tick items as you pack; the progress bar and essential-items warning help you avoid leaving critical items behind. **Unpack all** resets the list for the return journey or the next trip.

## 8. Places and offline notes

Save places with area, category, priority (Must see / Nice to see / If time), optional latitude/longitude, and notes; mark them visited as you go. **Notes** are stored on the device and available offline — hotel addresses, emergency numbers, meeting points. Pin important notes to keep them first.

## 9. Search and filters

The **Trips** view searches titles, destinations, travelers, itinerary items, bookings, confirmation codes, documents, expenses, packing items, places, and notes. Filter by All statuses, Upcoming, Active now, Past, or Archived. If nothing matches, **Clear search and filters** shows every trip again. Archive finished trips (**Archive trip** in the trip header, **Restore trip** to undo) to keep the list focused without deleting them.

## 10. Backup, import, export, and print

In **Data & settings**:

- **Export backup (JSON)** — a complete backup of every trip and setting.
- **Import backup** — shows a preview listing every trip in the file (title, destination, dates, item counts) before anything changes. Confirming keeps your current data as an undo snapshot, then replaces it; use **Undo** in the message after import, or **Restore undo snapshot** in Data & settings, to go back. Deleting a trip, an item, or all data is undoable the same way. Imported files are validated strictly: invalid dates, unsafe links, oversized files, and hostile entries are rejected or cleaned, never executed. Maximum backup size is 64 MB.
- **Expenses CSV / Itinerary CSV / Calendar (.ics)** — per-trip exports. CSV cells are protected against spreadsheet formula injection.
- **Print summary** — a clean printable trip summary (itinerary, bookings, expense totals, packing, places).

Keep backups somewhere private: they contain confirmation codes and notes you entered.

## 11. Data safety and privacy

All data stays on this device in local app storage. There is no account, tracking, advertising, analytics, or network sync. Export a backup before changing devices or uninstalling, because uninstalling may delete local data. **Delete all data** in Data & settings removes every trip and setting from the device.

## 12. Navigation and accessibility

The **Back** button appears whenever there is a previous view to return to (it is hidden on the Dashboard root, where it would do nothing). Escape closes dialogs and the phone menu. The Android back action and browser back return to the previous view, and close an open dialog first. Closing a form with unsaved changes asks before discarding; closing an unchanged form never asks. TravelForge supports keyboard navigation, visible focus, large touch targets, screen-reader labels, and reduced motion (system setting or the toggle in Data & settings). The route-rail menu is the main navigation; on phones it opens from the **Menu** button and closes with **Close menu**. The **Guide** view starts with a three-step summary and a contents list that jumps to each section.

## 13. Troubleshooting

- **Dates or countdown look wrong:** check the trip timezone in Edit trip.
- **Budget total seems incomplete:** look for currencies listed as not converted and add exchange rates.
- **Import fails:** confirm the file is a TravelForge JSON backup under 64 MB.
- **Storage full:** TravelForge tells you when a change could not be saved (it never pretends a failed save succeeded). Export a backup, then delete old trips. If saved data ever becomes unreadable, the original is preserved on the device and the app tells you instead of silently discarding it.
- **Windows SmartScreen warning:** the build is unsigned; only continue for builds obtained from the owner.
- **Android blocks the APK:** allow installation from the download source in Android settings, then retry.

## 14. Pro, license key, and support

TravelForge **Free is complete**: unlimited trips, itinerary, bookings, documents, expenses, packing, places, notes, search, backup, export, and print — no account, no ads, no time limit. Nothing in the free app will be taken away.

The **Pro & support** view shows your current plan and the planned **TravelForge Pro** extras: advanced budget reports, a custom packing template library, trip sharing packs, and optional end-to-end encrypted sync. Pro is **not on sale yet** and there is **no checkout in the app**.

### License key

If you already have a Pro license key, enter it under **Pro & support → License key**. Keys look like `TF1-XXXXX-XXXXX-XXXXX-C` and never contain `I`, `L`, `O`, `0`, or `1`. The app checks the key format and checksum on this device and stores **only the last 4 characters**; keep your full key somewhere safe. A format-valid key is saved as *pending verification* — it does **not** activate Pro by itself. Pro activates only after license verification, which becomes available when Pro launches; until then your plan remains Free. **Remove saved key** deletes the saved key from the device without affecting trips or settings. Importing a backup never grants Pro: a license in a backup returns to pending verification until it is verified again.

### Sponsor and crypto payment

Sponsor links will appear in **Pro & support** once they are published by A.R.J. A crypto payment gateway is planned with the Pro launch. **No wallet address is published in the app yet** — do not send payment to any address claiming to be TravelForge unless it is listed on the official project page: https://github.com/ARJ-CODEX/travelforge

## 15. About

TravelForge is published under the FORGE brand by A.R.J. Project page: https://github.com/ARJ-CODEX/travelforge — the repository contains this guide, release notes, and build instructions. Only install builds obtained from the owner.

## 16. Platform notes

Android (APK) and Windows (installer and portable) are the primary TravelForge apps. Both share one offline interface implementation, so features and data format are identical; backups move between devices by export/import. There is no cloud sync and no website account. Signed store releases require the owner's signing keys, which are never stored in the project.

## Bug reports and contributor credit

A person who submits a valid bug report that A.R.J verifies may opt in to public credit as a development contributor. With explicit consent, the contributor's chosen display name and GitHub profile may be listed in `CONTRIBUTORS.md` and linked from the README or guide.

Credit is never added without both verification and consent. Reporters may remain anonymous or use a pseudonym. Do not include passwords, API keys, private files, personal data, or unredacted security details in a public report. Duplicate, spam, self-promotional, abusive, or unverifiable reports are not eligible for credit.

Contributor credit is recognition only. It does not transfer ownership, copyright, licensing rights, payment rights, or project decision authority. A.R.J remains the owner of this app. A credited contributor may request correction or removal of their public credit. See `CONTRIBUTING.md` for the reporting and opt-in process.
