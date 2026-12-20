<p align="center"><img src="assets/app-icon.png" width="140" alt="MiPnP+ PRO 1132 VETO logo"></p>

# MiPnP+ PRO 1132 VETO

**Zoom Health Check & recovery engine for macOS and Windows.** MiPnP+ PRO 1132 VETO closes Zoom safely, checks your device and your connection to Zoom, applies the repairs you approve, verifies the result and produces a colour-coded summary report in the console and PDF. Everything runs locally: no account, no telemetry.

<p align="center"><img src="docs/screenshots/app-finished.webp" width="49%" alt="Completed run"> <img src="docs/screenshots/report-summary-preview.webp" width="49%" alt="Summary Diagnostics Report PDF"></p>

## Features (v3.0)
- **Three Recovery Profiles (safe-by-default).** Choose **Quick Check** (read-only), **Standard Repair** (close Zoom, verify updates, refresh cache & DNS without signing you out), or **Deep Reset** (opt-in local state reset with full recovery snapshot).
- **Closes Zoom safely first.** Zoom is asked to quit normally (including Windows webview helper processes); it stays open if a meeting is in progress unless you tick *End the meeting*.
- **20 live preflight checks (parallelised)** with 4-state badges (pass, warning, info, fail) and an interactive **Check Inspector** with 1-click contextual actions. Includes latency, jitter, packet loss, download speed, system clock skew, TLS certificate integrity (corporate SSL-inspection detection), and RFC 5389 STUN UDP media reachability.
- **Correlated Root-Cause Triage Engine.** Synthesises check failures into ranked diagnoses (VPN + jitter, clock skew + TLS failure, SSL-inspecting proxy, blocked UDP media, outdated Zoom, or clean-device Error 1132 guidance) with an ordered action plan.
- **Colour-coded console summary & Run History.** Smooth in-place task updates, a colour-coded summary report rendered directly in both the desktop console and CLI, plus a Run History drawer with a readiness score trend sparkline.
- **Reversible repairs** with atomic recovery snapshots (including cross-volume `EXDEV` fallback); newer files are never overwritten.
- **Official Zoom updates only:** signature-verified (Apple Team ID and Gatekeeper on Mac, Authenticode on Windows).
- **Camera, microphone and speaker tests**, saved into the next report.
- **Reports (Schema v2):** Summary Diagnostics Report PDF (US Letter landscape), text, ANSI and JSON, plus *Copy for Zoom Support*.
- **Honest readiness score:** green only at 100, amber 75–99, red below 75; overlapping hardware hints are never double-penalised.
- **Optional System Tray / Menu Bar badge** with quick status and one-click Quick Check.
- **Chromium extension** for Zoom-only site-data cleanup, bundled in both apps and available separately.
- **14 languages:** English, Spanish, French, German, Italian, Portuguese, Dutch, Polish, Turkish, Arabic (right to left), Hindi, Chinese, Japanese and Korean. Reports follow the app language or stay in English for Zoom Support.
- **Built-in User Guide, Pre-Launch Install Guide & Policies:** Quick-access footer links inside the app and website covering macOS Gatekeeper and Windows SmartScreen pre-launch installation, Privacy Policy, Terms of Use, and Security Policy.

MiPnP+ PRO 1132 VETO cannot remove a Zoom account restriction. Error 1132 can be an account-level matter that only Zoom can review.

## Download
Builds are published on the **[Releases](https://github.com/Mi3LDN/MiPnP-PRO-1132-VETO/releases)** page. Both apps include the Chromium extension, which is also attached separately:
- macOS 13+ (Apple silicon and Intel): `.dmg`
- Windows 10/11 (x64 and ARM64): installer `.exe` and portable `.exe`
- Chromium extension (Chrome, Edge, Brave): `MiPnP-PRO-1132-VETO-Chromium-Extension.zip`

Verify a download against `SHA256SUMS.txt` (see [Security](SECURITY.md)). If macOS Gatekeeper or Windows SmartScreen warns on an unsigned pre-launch build, follow the **Pre-Launch Install Guide** (`website/guide.html` or the in-app footer).

## Develop
```bash
npm ci                    # install exact dependency versions from package-lock.json
npm run install:electron  # fetch the Electron runtime
npm run start:desktop     # run the Electron desktop app
npm run check             # syntax-check all files + TypeScript check + run the full test suite
npm run diagnose          # read-only command-line diagnostic with ANSI colour output
npm run start:local       # read-only browser mode on 127.0.0.1
```

## Release (DMG and EXE)
Push a tag such as `v3.0.0`. The **Build and release** workflow tests, builds the macOS DMG/ZIP and Windows installer/portable EXE, signs them if the signing secrets are set, and attaches them with `SHA256SUMS.txt` to a draft GitHub Release. Binaries are never committed to this repository. Signing and notarisation setup: [docs/RELEASE-PLAN.md](docs/RELEASE-PLAN.md).

In-app update notifications check this repository's latest release (`package.json → mipnp.updateRepo`).

## Repository layout
| Path | Contents |
|---|---|
| `main.js`, `preload.js` | Electron main process (with optional tray) and secure IPC bridge |
| `core/` | Modular Check/Repair Registry, 20 diagnostics & media probes, Root-Cause Triage Engine, Zoom control, repairs, reports (PDF/TXT/ANSI/JSON), design tokens, TypeScript definitions |
| `renderer/` | Adaptive light/dark industrial UI with Check Inspector, Triage Panel, Colour-Coded Console Summary, Run History, and Guides/Policies modal |
| `browser-extension/chromium/` | Zoom-only site-data cleanup extension (unified industrial theme) |
| `website/` | Product website, user & pre-launch install guide (`guide.html`), and policy pages |
| `assets/` | Semi-transparent yellow AI lines & 1132 logos, app icons, report logo, fonts, `brands/` slot for official platform logos |
| `build/` | macOS entitlements |
| `scripts/` | Launchers, build scripts, syntax check, logo generator (`scripts/brand/`) |
| `tests/` | Comprehensive Node test suite |
| `docs/` | Release plan, checklist, branding, screenshots |

## Policies & Guides
[User & Pre-Launch Guide](website/guide.html) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · Terms of Use: `website/terms.html`

## Licence
Source code: [MIT](LICENSE). Montserrat font: SIL Open Font License (`assets/fonts/OFL-Montserrat.txt`). The MiPnP+ PRO 1132 VETO name and logo are not covered by the code licence.

*Independent third-party utility. Not affiliated with or endorsed by Zoom Communications, Inc. “Zoom” is a trademark of Zoom Communications, Inc.*
