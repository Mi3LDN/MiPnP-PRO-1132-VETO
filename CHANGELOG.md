# Changelog

All notable changes to MiPnP+ PRO - 1132 VETO.

## 3.1.0

### Safety, Security & Accuracy
- **Safe-by-default profile:** Standard Repair is now the default profile (`settingsVersion: 5`); Deep Reset is strictly opt-in so local Zoom settings/sessions are never reset unexpectedly.
- **Accurate VPN & Wi-Fi detection:** macOS link-local `utun` interfaces (`fe80::`) no longer trigger false-positive VPN warnings; Windows `Wi-Fi`/`WLAN` and major VPN adapters (Tailscale, WireGuard, NordLynx, GlobalProtect, AnyConnect, OpenVPN) are accurately classified.
- **Hardened local servers & zero production dependencies:** Allowlisted static paths in `browser-server.js`; added `Host`/`Origin` validation, `X-Frame-Options: DENY`, and session token auth to `server.ts`; moved dev-preview-only `express`/`dotenv` into `devDependencies`.
- **PDF race fix, installer pruning & PII redaction:** Export/Open PDF now awaits in-flight Chromium localization; `stageZoomInstaller()` prunes stale installers; `redact()` now strips IPv6 addresses and case-insensitive Windows home paths.
- **Window state persistence:** Desktop window size and position are persisted safely within display `workArea`.

### Smart Triage & Reactive Engine
- **Registry-wired, isolated probes:** `CheckRegistry` and `RepairRegistry` are now wired directly into `scan()` and `AutonomousEngine` with per-plugin error isolation, per-check timeouts, non-blocking async memory/disk probes, cleared DNS timeouts, and `AbortSignal` cancellation.
- **More accurate network & clock diagnostics:** Severe clock drift is inferred from TLS `CERT_NOT_YET_VALID`/`CERT_HAS_EXPIRED` when HTTPS fails; STUN UDP probe supports IPv6 fallback; latency/jitter now measures pure single-RTT TCP connect time.
- **Weighted, history-aware triage & batched saves:** Root causes are ranked by severity and weight; multi-run history detects readiness drops, latency spikes, and repeated clean-device Error 1132 runs; `report.json` writes are checkpointed per phase to cut disk churn.

### Modularity, CLI & CI
- **Modular renderer & live download progress:** Extracted UMD helpers (`renderer/modules/ui-helpers.js`, `triage-renderer.js`) and wired real-time Zoom installer download percentage/MB progress into the UI.
- **MDM-ready CLI:** Added `--json`, `--quiet`, `--help`, and structured exit codes (`0` Ready, `2` Needs attention/Deferred, `1` Incomplete/Error).
- **Strict TypeScript & cross-OS CI:** Enabled `"strict": true` in `tsconfig.json`, expanded CI tests to `ubuntu-latest`, `macos-15`, and `windows-latest`, and enforced production `npm audit`.

## 2.8.0

### Flat matte grey look
- All previous styling was removed and the stylesheets rewritten from scratch: flat matte grey panels on a charcoal background, with no shadows or sheen, accented in cyan, purple, pink and pastel green, used on their own and blended as one gradient.
- Main buttons and the 1132 VETO plate are pastel green. Selected items (language tiles, the recommended download, the start button during a run) get a border in the four-colour gradient.
- The summary PDF (English and translated) now uses the app theme: charcoal page, grey panels and the app's status colours.
- A faint "1132" code pattern runs behind the app window and the website.
- New AI lines drawn like a circuit board, with dot terminals; every line carries all four accents as its own gradient.
- **ANSI logo:** the command-line run and the ANSI report export now open with the logo as 24-bit ANSI block art beside the wordmark in the "ANSI Shadow" terminal font, in the four accents. Narrow terminals get the lettering only; `NO_COLOR` gets plain text. ANSI colours now match the app theme.
- Fixed: the AI-lines artwork was missing from the packaged app, so the installed app showed plain headers.

### Languages
- **14 languages:** English, Spanish, French, German, Italian, Portuguese, Dutch, Polish, Turkish, Arabic, Hindi, Chinese (Simplified), Japanese and Korean. The whole app is translated: every screen and dialog, the live console, preflight checks, engine messages and the summary.
- **First-launch language prompt** with the computer's language preselected; tapping a language switches the app straight away. Change it any time under Settings → Language.
- **Arabic** runs right to left (the brand wordmark stays left to right).
- **Reports in your language:** the summary PDF and "Copy for Zoom Support" follow the app language. Translated PDFs are printed by Chromium from an HTML copy of the same one-page layout so every script is drawn correctly; the English PDF is kept next to it as `summary.en.pdf`. Settings → **Reports in English** keeps reports in English for Zoom Support. The TXT, ANSI and JSON logs stay in English as technical records.
- Translations live in `locales/<code>.txt` (numbered lines) and are built into `locales/<code>.js` by `scripts/build-locales.js`, which checks placeholders and markup. Anything without a translation is shown in English. The translations were written without native-speaker review; please have each language checked before a public release.

### New look
- **AI lines:** faint circuit traces run from the logo across every header that carries it (app header, website header and hero, PDF report header).
- **New logo** from the supplied artwork: app icon (macOS ICNS, Windows ICO, PNG sizes), report logo, website logo and favicon, and Chromium extension icons.


### Fixes from the pull-request review
- **Zoom is never closed on a guess.** If the meeting check fails (a timeout, or `pgrep` erroring rather than finding nothing), Zoom is left open unless you ticked "End the meeting". Only `pgrep` exit code 1 means "not running".
- **Updates fail closed.** If the Windows Zoom policy registry can't be read, no installer is opened. The installer signer check now parses the certificate subject properly, so an `O=` inside another field can't pass. A bad redirect during the installer download now fails the download instead of crashing the app.
- **Installer first, then stop.** Once a Zoom installer is opened, the rest of that run (cache, advanced reset, DNS, Zoom launch) waits for the next run.
- **Recovery snapshots survive interruptions.** Each snapshot writes a manifest before anything moves and updates it as it goes. At start-up the app lists any snapshot left by a crash or a failed save. Moves and restores never replace files that appeared in the meantime, and a finished restore removes the snapshot from disk.
- **One operation at a time.** Recovery runs, manual repairs and restores share one lock, and only one copy of the app can run.
- **Per-run choices stay per-run.** Unticking an automation in the start prompt no longer changes the defaults under Advanced controls.
- **Reports:** credentials such as `Authorization: Bearer …` are fully redacted; four-part Zoom versions are no longer shown as `[IP REDACTED]`; scores are no longer penalised twice; deferred steps stop a run being called Ready; a repaired DNS problem can finish Ready at 100; the PDF says "Ended at your request" when you chose to end the meeting, and only says "No action needed" for a Ready result; very fast connections show "At least N Mbps" instead of "could not be measured".
- **Other fixes:** a double-click on Start can't open two prompts; ANSI export works in browser mode; the Windows source launcher no longer exits after the npm version check; the extension removes cookies over https only; the Windows installer and portable EXE have different file names; tests use their own data folder.
- **Builds and website:** pull-request builds are unsigned and never see signing secrets; signing moves to a `release` environment. The website's extension and checksum downloads link to the GitHub release.

### Design
- **Preflight loading effect:** the box glow is gone; while a run is in progress, the names and symbols of checks still loading now pulse with a soft gold glow.
- **Flat wordmark weight:** Montserrat ExtraBold with tight tracking, closer to the logo lettering than the previous Black weight.
- **Logos only:** the neutral computer symbols beside the Apple, Windows and Chromium logos are removed (app header, heading and download cards). In the "One toolkit" heading, the logos sit on the text baseline so "and" lines up.
- **Platform logos:** white Apple, Windows and Chromium logos (supplied by the owner) are added. They appear next to the OS version in the app header, and on the website in the "One toolkit" heading and the download cards.
- **Flat wordmark:** "MiPnP+ PRO", the 1132 VETO plate and "AUTONOMOUS RECOVERY ENGINE" are plain text in the logo's colours (white, gold, black on gold), with no effects, in the app header, the website and every policy page. The badge logo keeps its artwork.
- **Website hover animation:** buttons lift with a soft glow, the download arrow nudges and nav links underline. Boxes and cards lift with a gold edge and their icons react. All of this is off for reduced motion.
- **Website:** the third preview is a full-page screenshot of the start prompt, and the disclaimer section uses the page's smallest text size (11px).

## 2.7.1

- **Logo:** every logo is now built from the approved artwork (`assets/brand-source/MiPnP-PRO-reference.png`) by `scripts/brand/build_from_reference.py`. This covers the app and installer icons, extension icons, PDF logo, the website hero and favicon, and the app and website header wordmarks. Corners are transparent. The vector redraw is retired.
- **Website hero:** a light sweep clipped to the badge, an orbiting sheen around the gear, twinkling glints, a breathing gold glow, a gentle float and a floor reflection (all off for reduced motion).
- **Official platform logos:** `assets/brands/` and `website/assets/brands/` now accept SVG or PNG.
- **PDF heading:** flat, with no effects: "Summary" in white and "Diagnostics Report" in orange.
- **Header tagline:** "AUTONOMOUS RECOVERY ENGINE" spans exactly the width of the wordmark above it in the app and on every website page.
- **Website previews:** a carousel showing one full-size screenshot at a time, with arrows that appear on hover on each side, position dots, arrow-key and swipe support, and wrap-around.

## 2.7.0

- Chromium extension bundled inside the DMG and EXE (`resources/chromium-extension`, opened from Advanced controls → Open extension folder), and released separately.
- Optional official Apple, Windows and Chromium logo slots in the app header and on the website.
- Montserrat lettering; chrome and gold metallic text; chamfered 1132 VETO plate.
- MIT licence; in-app update checks point at Mi3LDN/MiPnP-PRO-1132-VETO.

## 2.6.0

### New
- **Meeting detection.** Before closing Zoom, MiPnP+ PRO checks for Zoom's meeting helper processes. If a meeting appears to be in progress, the start prompt shows a warning and Zoom is left open unless you tick "End the meeting and close Zoom".
- **Network quality to Zoom.** Latency and jitter (repeated secure handshakes to zoom.us) and download speed (a capped partial download from Zoom's CDN, discarded immediately), graded against Zoom's HD guidance. These appear in live preflight, the PDF, the text reports and Copy for Zoom Support.
- **Device tests in reports.** Camera, microphone (peak level) and speaker (heard / not heard) results are saved and included in the next report.
- **Copy for Zoom Support.** Copies a short, redacted summary to the clipboard.
- **Update notifications.** Checks GitHub Releases for a newer MiPnP+ PRO. Off until `package.json → mipnp.updateRepo` is set.
- **ANSI report.** Each run also writes `summary.ansi`, a colour-coded terminal version of the report, with an Export ANSI log button.

### App
- Both start buttons are one flat colour with no contrasting border. The symbol matches the label colour and they glow until pressed.
- During a run, Start Complete Recovery shows an animated spinner and "Recovery in Progress...".
- The line under the button shows live console updates, plus chips for the automations in this run.
- The console uses ANSI terminal styling: monospace, `[ PASS ]`, `[ WARN ]` and similar tags in the standard terminal colours.
- Preflight checks glow while they are loading, and three network checks were added.
- Start prompt: each option sits in its own glass box, under a camera-icon header.
- Help button is blue and settings is grey, both with white symbols. The "/" before AUTONOMOUS RECOVERY ENGINE is gone, and a small OS icon sits beside the OS version.
- All metallics are brushed stainless steel silver and gold, including the logo.

### Summary PDF
- The heading is "Summary Diagnostics Report", with "Summary" in stainless silver and "Diagnostics Report" in stainless gold.
- Faint light-grey page behind white boxes.
- Values are colour-coded by status.
- New rows for latency and download speed, meeting status and device tests.

### Website
- AUTONOMOUS RECOVERY ENGINE replaces SYSTEM GUARDIAN.
- Green FREE DOWNLOAD buttons with a download symbol.
- OS symbols, numbered gold circles on the steps, and a full feature list.
- Animated logo: the gear turns slowly and a light sweep crosses it (switched off for reduced motion).
- Privacy Policy, Terms of Use and Security pages.
- Removed the branding caption and the text under the hero buttons.

### Repository
- Lean layout: docs in `docs/`, `CHANGELOG.md`, `.gitignore` and `.gitattributes`, a committed `package-lock.json`, and macOS entitlements.
- A release workflow attaches the signed DMG/EXE and `SHA256SUMS.txt` to a GitHub Release. Binaries are never committed.
- Tests: 61, all passing.

## 2.5.0

### Recovery process (identical on macOS, Windows and Linux)
- **Zoom is closed before anything else.** Zoom is asked to quit normally first, then the process is ended only if it doesn't close within 12 seconds. The result is verified and logged as a change (`core/zoom-control.js`). Background scans never close Zoom.
- **All automations are on by default.** Pressing Start Complete Recovery shows a prompt listing every automation, all ticked: close Zoom, install official updates, cache refresh, advanced state refresh, start Zoom when finished. Untick anything for that run. This prompt replaces the separate per-repair confirmations. Existing installs are migrated so everything starts ticked.
- **Readiness is honest.** 100 means Ready, and only then. Deferred items, task warnings and failures lower the score, so "100" and "Deferred" can no longer appear together. The workflow-coverage step no longer adds a permanent deferral and warning to every run, which was why every run said Deferred.
- **Battery / power** no longer shows amber on desktops. A Mac or PC with no battery is on mains power and passes. Linux battery status was added.
- **Media permissions** are reported as "use the device test buttons" instead of a permanent warning.
- The Windows launch scripts now check the Node.js version, as the Mac scripts already did.

### App interface
- New vector logo with upright lettering, transparent corners and a straight-edged 1132 VETO plate. The MiPnP+ PRO wordmark is metallic (chrome and gold) everywhere.
- The OS is no longer shown as a button. The header shows an OS icon, the OS name and version (e.g. macOS 15.6 Sequoia, Windows 11) and the processor (model, architecture, cores).
- Round help button (?) with a short guide and links to Zoom's error 1132 article and Zoom Support.
- Live preflight: an icon for each check, and a green tick or red cross for the result (details on hover).
- Console: one row per task. Status and result update in place (Running… → result).
- Readiness ring and progress bar: green at 100, amber 75–99, red below 75.
- Silver play symbol on Start Complete Recovery.
- Camera, microphone and speaker tests are icon-only round buttons that turn green while active.
- The summary shows System, Zoom and Execution cards with icons. All section headers have icons.

### Summary PDF
- Landscape US Letter (ANSI A), laid out like the reference: logo with transparent corners, "SUMMARY DIAGNOSTICS REPORT" as the heading in metallic lettering, readiness banner, four cards (Run Summary, System Overview, Zoom Status, Network & Media), Actions Performed table, Items Requiring Attention, numbered Recommended Next Steps, and a footer with the report ID, time and device.
- Colour-coded throughout: green Passed, amber Warning/Deferred, red Failed, grey Skipped.

### CLI
- ANSI colour output (when run in a terminal; respects `NO_COLOR`), using the same status colours and the metallic brand colours.

### Website
- Real app screenshots and a real PDF render replace the concept images.
- Metallic wordmark, straight-edged 1132 VETO plate, neutral platform icons, new logo and favicon.

### Tests
- 13 new tests in `tests/v2.5.test.js` (53 in total, all passing).

## 2.4.3

### Security
- **Zoom installer verification pinned to Zoom's identity.** macOS now requires a Developer ID Installer signature from Team ID `BJ4HAAB9B3` plus a Gatekeeper (`spctl`) assessment. Previously, any output that contained the text "Zoom Video Communications" passed. Windows now requires a `Valid` Authenticode status and an exact `O=` Organisation match.
- **Zoom's 2024 rename handled.** Zoom Video Communications, Inc. is now Zoom Communications, Inc. Both legal names are accepted, but only in the right certificate field. Before this fix, once Zoom re-signed under the new name, every legitimate update would have been rejected.
- **Chromium extension:** the cleanup script now runs in the extension's `ISOLATED` world instead of `MAIN`, so page scripts can't intercept or fake the cleanup calls. HTTPS is now required on the second tab check as well.
- **Local browser server:** the token comparison is now constant-time. Unreachable repair, restore and launch code and an unused installer path were removed (the server was already read-only in practice). Linux uses `~/.local/share` rather than a macOS-style path.

### Safety / behaviour
- **Automatic installer opening is now opt-in.** `automaticZoomUpdates` defaults to `false`. Before this, a first launch with "diagnostics at launch" on could download and open a Zoom installer without the user asking.
- **Background scans are unattended.** The 15-minute monitor never opens the advanced-reset dialog, never opens an installer and never launches Zoom. It records those steps as deferred or skipped instead.
- **Advanced-reset restore** now validates every item first, refuses symlinked paths, checks for Zoom before each move, and rolls back if it fails partway. This matches the cache restore. Previously a failure midway left a half-restored state.

### Housekeeping
- Versions aligned at 2.4.3 across the app, the extension manifest (previously 2.4.1) and the UI badge.
- The updater User-Agent is taken from package.json (it previously said 1.1.0).
- CI artifact names use the git tag (previously hard-coded to v2.4.0).
- 5 new regression tests in `tests/review-2.4.3.test.js` (40 tests in total, all passing).

### Website
- Images converted to WebP and resized, and unused assets removed: about 10 MB down to about 0.7 MB.
- Mobile header no longer wraps into a cramped block.
- Heading changed from "Three platforms" to "macOS, Windows and Chromium". "How to" is now "How it works", and the logo alt text is corrected.
- `downloads/SHA256SUMS.txt` is published and linked from the developer preview section.

## 2.4.2

### Branding refresh
- Approved user-supplied metallic gear-and-gold 1132 VETO badge used as the **actual application and installer icon**. No ESP font dependency.
- All icon sizes, Windows ICO, macOS ICNS, extension icon sizes and splash regenerated from that badge.
- Original image is preserved at `assets/approved-master.webp`. SVG icon uses embedded raster to retain the approved 3D effects; it is not an editable vector illustration.

### Report improvement
- New **single-page** branded PDF is produced for completed, failed or cancelled diagnostics, including logo, result, three quick status cards, passed checks, issues, next steps, and run metadata.
- Full audit remains in `summary.txt`, `report.json` and `audit.jsonl`. PDF shows a bounded selection to maintain readability and is *not* the full audit.
- Example summary uses demo data, not a verified device scan.

### Website
- Dedicated error 1132 explanation, platform cards, how-to instructions and preview gallery.
- Preview graphics are labelled illustrative; the sample PDF image is an authentic rendering from the application's report generator.
- Website deployment ZIP supplies actual source/extension download links; standalone application source ZIP also contains website and extension source trees.

### Release limitations
- This is a source/test package, not a signed Mac DMG or Windows EXE. Do not label it as a proven 1132 solution.
- Physical-device tests and original workflow parity validation remain outstanding.

## 2.4.1

- Removed requested terminology from the desktop UI, built-in task labels, summary exports and marketing webpage.
- Updated the browser companion's description and notices.
- Kept the platform workflow coverage log, backup safeguards, recovery permissions, and local diagnostic audit.
- Preserved the existing 1132 VETO product name, platform support caveats and verified task outcomes.
- Rebuilt the website download kit with matching source and extension packages.

No physical Mac/Windows or production Zoom meeting acceptance is claimed by this content-only release.
