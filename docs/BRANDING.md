# MiPnP+ PRO — 1132 VETO · Industrial appearance

The desktop app has one **replaced** source stylesheet, `renderer/styles.css`.
It does **not** load any former theme skin or layering overrides.

## Theme behaviour

- **System (Auto)** — default. Follows macOS/Windows light/dark setting, including live changes.
- **Light** — bead-blasted silver aluminium (`#E3E6EA`, panels `#EFF1F4`).
- **Dark** — anodised gunmetal (`#16181D`, panels `#20232A`).
- Both use precise edges, restrained metallic surface gradients, 3–4 px radii and safety yellow `#FACC15`.
- State colours remain meaningful (green success, yellow warning, red error); status is never colour-only.
- Choose **Settings → Appearance**. Selection persists in `state.json` as `theme`.

## Typography

**JetBrains Mono** is the only named UI font family in the desktop stylesheet.
Regular and Bold are fetched from the official JetBrains release **v2.304** at build-time by
`scripts/prepare-jetbrains-font.js`, with the distribution SHA-256 checked before
extraction and the OFL licence copied to the package. No ad hoc font substitutes are
declared in app styles. Native fallback for glyphs outside JetBrains Mono's coverage may
be provided by the operating system, notably in some of the fourteen translations.

The ANSI terminal logo and ANSI export remain separate and unchanged.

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
