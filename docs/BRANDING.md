# MiPnP+ PRO — 1132 VETO · Industrial appearance

The desktop app has one **replaced** source stylesheet, `renderer/styles.css`.
It does **not** load any former theme skin or layering overrides.

## Theme behaviour

- **System (Auto)** — default. Follows macOS/Windows light/dark setting, including live changes.
- **Light** — bead-blasted silver aluminium (`#E3E6EA`, panels `#EFF1F4`).
- **Dark** — anodised gunmetal (`#16181D`, panels `#20232A`).
- Both use precise edges, restrained metallic surface gradients, 3–4 px radii and logo amber `#FDBF0F`.
- State colours remain meaningful (green success, amber warning `#FDBF0F`, red error); status is never colour-only.
- Choose **Settings → Appearance**. Selection persists in `state.json` as `theme`.

## Typography

**Barlow Condensed** (Regular, Medium, SemiBold, Bold) is the tall, narrow industrial UI font family across the desktop app, footer links, dialogs, and website.
**Share Tech Mono** is used for narrow ANSI headers (`MiPnP+ PRO 1132 VETO` / `ZOOM HEALTH CHECK`), badges, readiness meter telemetry, and the process console, with `1132` in logo amber `#FDBF0F` and `PRO` as a transparent cutout inside a white filled box.
All WOFF2 font files are bundled locally in `assets/fonts/` and `website/assets/fonts/` and verified by `scripts/verify-fonts.js`.

The ANSI terminal logo and ANSI export use the exact logo colour `#FDBF0F` (`253;191;15`).

## Scope

This migration replaces the **desktop renderer's** theme and removes its previous spectrum
palette, circuit-line and code-background references. The application still uses its own
existing recovery, diagnostics, console, translated screens, extension and report services.

The **website** and **generated PDF** are separate renderers and remain unchanged by this
app UI pull request; matching them requires separate source-level replacements, not CSS
overlays. Do not represent this PR as a redesign of those surfaces.

## Review gates

- Run the full Node suite and lint/syntax checks.
- Run unsigned macOS and Windows build jobs, including verified font acquisition.
- Inspect light, dark and system-following modes on real devices; test Arabic RTL and long
  strings, native permission dialogs, all 17 preflight cells and the console.
- Do not merge or publish an installer solely on the basis of these source assertions.
