# TravelForge Research

Research completed before implementation. TravelForge is an installable Android and Windows app by A.R.J (FORGE brand); the shared interface code is an implementation detail, not a web product.

## Competitor findings

- Email-forwarding organizers organize bookings forwarded by email into a chronological itinerary; strengths are booking import and calendar sync, weaknesses are no budget tracking, no packing lists, and document limits on the free tier. TravelForge covers bookings, documents, budget, and packing together, offline and free of account requirements.
- Collaborative map-first planners offer with group expense splitting; offline access and route optimization often sit behind a Pro paywall. TravelForge makes offline use the default for the whole trip, not a paid extra.
- Polished Apple-platform planners offer day-by-day timeline and multi-currency expenses on Apple platforms. TravelForge targets Android and Windows installable apps with the same timeline depth plus packing and document-expiry warnings.
- Common paid features across competitors — offline itinerary, unlimited documents/attachments metadata, budget tracking, calendar export — are included in TravelForge without a paywall, within local technical limits.
- Deliberately not copied: email-forwarding import and cloud collaboration require servers, accounts, and privacy trade-offs that conflict with the offline, on-device design. Manual booking entry with confirmation codes covers the core need.

## Standards applied

- Web App Manifest and service-worker guidance (MDN/Chrome): name, standalone display, 192/512 icons, separate maskable icon with artwork inside the central safe zone (radius 40% of width), cache-first app shell with old-cache cleanup, secure-context registration only.
- WCAG-oriented practice: visible focus, keyboard operation, aria labels and live regions, 44px+ touch targets, `prefers-reduced-motion`, skip link, sufficient contrast of gold text on glossy black.
- Content Security Policy: `default-src 'self'`, no inline scripts, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. All user text is rendered with `textContent`, never injected as HTML.
- Date/time correctness: date-only arithmetic in UTC so DST never shifts a calendar day; countdown uses the destination IANA timezone via `Intl.DateTimeFormat`; impossible dates (for example 2027-02-30) are rejected; `.ics` export converts destination wall times to UTC instants (correct across DST in every client, overnight items included) and uses `VALUE=DATE` for all-day items; itinerary and bookings are both exported.
- CSV safety: cells beginning with `=`, `+`, `-`, or `@` are neutralized against spreadsheet formula injection.
- Money: amounts keep currency-appropriate precision (for example zero decimals for JPY); equal splits allocate remainder minor units deterministically so shares sum exactly; conversion uses only user-entered exchange rates. No rate is ever invented or fetched.

## Platform research and limits

- Android via Capacitor 7 (core, CLI, Android platform, and App plugin versions aligned): `androidScheme: https`, cleartext and mixed content disabled, hardware back handled through the App plugin `backButton` listener, pause saves state. The workflow stages only the listed interface files, installs launcher icons from the maskable icon, and builds a debug APK with Gradle. Store-ready signed AAB/APK requires the owner's signing key, which is never stored in the project. No Android permissions are requested beyond defaults.
- Windows via Electron 35 + electron-builder 26: sandboxed renderer, context isolation, Node integration disabled, no IPC surface, navigation/window-open locked to local files (explicit https booking links open in the system browser), single-instance lock, NSIS installer and portable targets, ICO icon. Unsigned builds trigger SmartScreen; code signing requires the owner's certificate.
- Lifecycle: one countdown interval, stopped on page hide; no workers, child processes, connections, or services are created by the shells, so closing leaves no zombie processes. Local storage is the only persistence; uninstalling may delete it, so backup export is prominent.
- Performance: zero runtime dependencies, single small stylesheet and scripts, transform/opacity animations, no full-screen rerenders during typing beyond the list being filtered.

## Icon research

- Flat 2D fusion icon: a gold-outlined suitcase with vivid glossy red straps and wheels, a compass dial as its front clasp (red needle pointing to the destination), a dotted gold route looping around the case from a red start dot, and a red location pin. Glossy black frame, shiny gold outlines, glossy red accents; no white or off-white anywhere; transparent outside the frame; black only inside. One bold silhouette keeps the suitcase, compass, route, and pin readable at 32 px.
- Meaningful artwork sits inside the maskable safe zone; the maskable variant is full-bleed black with scaled artwork. Verified under circle, squircle, and rounded-square masks at 160 px plus circle masks at 96/64/48/32 px (docs/icon-framing-proof.png) and by pixel checks in tools_make_icons.py (zero white/off-white pixels in every PNG and ICO entry, transparent corners on the standard icon, opaque black corners on maskable/Apple).
