<p align="center"><img src="assets/app-icon.png" width="140" alt="MiPnP+ PRO 1132 VETO logo"></p>

# MiPnP+ PRO — 1132 VETO

**Autonomous Zoom readiness and recovery engine for macOS and Windows.** MiPnP+ PRO closes Zoom safely, checks your device and your connection to Zoom, applies the repairs you approve, verifies the result and produces a colour-coded report. Everything runs locally: no account, no telemetry.

<p align="center"><img src="docs/screenshots/app-finished.webp" width="49%" alt="Completed run"> <img src="docs/screenshots/report-summary-preview.webp" width="49%" alt="Summary Diagnostics Report PDF"></p>

## Features
- **Closes Zoom safely first.** Zoom is asked to quit normally; it is left open if a meeting appears to be in progress, unless you choose to end it.
- **One start prompt.** Every automation is ticked by default (close Zoom, official updates, cache refresh, advanced state refresh, start Zoom). Untick anything for that run.
- **17 live preflight checks**, including latency, jitter and download speed to Zoom. Each shows a green tick or a red cross.
- **ANSI-style live console**, one row per task, updating in place.
- **Reversible repairs** with recovery snapshots; newer files are never overwritten.
- **Official Zoom updates only:** signature-verified (Apple Team ID and Gatekeeper on Mac, Authenticode on Windows).
- **Camera, microphone and speaker tests**, saved into the next report.
- **Reports:** Summary Diagnostics Report PDF (US Letter landscape), text, ANSI and JSON, plus *Copy for Zoom Support*.
- **Honest readiness score:** green only at 100, amber 75–99, red below 75.
- **Chromium extension** for Zoom-only site-data cleanup, bundled in both apps and available separately.
- **14 languages:** English, Spanish, French, German, Italian, Portuguese, Dutch, Polish, Turkish, Arabic (right to left), Hindi, Chinese, Japanese and Korean. Chosen on first launch (your computer's language is preselected) and changeable in Settings. Reports follow the app language, or stay in English for Zoom Support.

MiPnP+ PRO cannot remove a Zoom account restriction. Error 1132 can be an account-level matter that only Zoom can review.

## Download
Builds are published on the **[Releases](https://github.com/Mi3LDN/MiPnP-PRO-1132-VETO/releases)** page. Both apps include the Chromium extension, which is also attached separately:
- macOS 13+ (Apple silicon and Intel): `.dmg`
- Windows 10/11 (x64 and ARM64): installer `.exe` and portable `.exe`
- Chromium extension (Chrome, Edge, Brave): `MiPnP-PRO-1132-VETO-Chromium-Extension.zip`

Verify a download against `SHA256SUMS.txt` (see [Security](SECURITY.md)).

## Develop
```bash
npm ci                    # install exact dependency versions from package-lock.json
npm run install:electron  # fetch the Electron runtime
npm start                 # run the desktop app
npm run check             # syntax-check all files + run the test suite (61 tests)
npm run diagnose          # read-only command-line diagnostic with ANSI colour output
npm run start:local       # read-only browser mode on 127.0.0.1
```

## Release (DMG and EXE)
Push a tag such as `v2.6.0`. The **Build and release** workflow tests, builds the macOS DMG/ZIP and Windows installer/portable EXE, signs them if the signing secrets are set, and attaches them with `SHA256SUMS.txt` to a draft GitHub Release. Binaries are never committed to this repository. Signing and notarisation setup: [docs/RELEASE-PLAN.md](docs/RELEASE-PLAN.md).

In-app update notifications check this repository's latest release (`package.json → mipnp.updateRepo`).

## Repository layout
| Path | Contents |
|---|---|
| `main.js`, `preload.js` | Electron main process and secure bridge |
| `core/` | Diagnostics, Zoom control, repairs, network quality, reports (PDF/TXT/ANSI/JSON), updater |
| `renderer/` | The single-page app UI |
| `browser-extension/chromium/` | Zoom-only site-data cleanup extension |
| `website/` | Product website and policy pages (downloads are hosted separately) |
| `assets/` | Vector logo, app icons, report logo, Montserrat font, `brands/` slot for official platform logos |
| `build/` | macOS entitlements |
| `scripts/` | Launchers, build scripts, syntax check, logo generator (`scripts/brand/`) |
| `tests/` | Node test suite |
| `docs/` | Release plan, checklist, branding, screenshots |

## Policies
[Privacy](PRIVACY.md) · [Security](SECURITY.md) · Terms of Use: `website/terms.html`

## Licence
Source code: [MIT](LICENSE). Montserrat font: SIL Open Font License (`assets/fonts/OFL-Montserrat.txt`). The MiPnP+ PRO name and logo are not covered by the code licence.

*Independent third-party utility. Not affiliated with or endorsed by Zoom Communications, Inc. “Zoom” is a trademark of Zoom Communications, Inc.*
