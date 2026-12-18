# MiPnP+ PRO - website integration / pre-release

This folder is a self-contained static download microsite. Upload it as a directory such as `/tools/mipnp/` on your existing website hosting. No external JavaScript, tracker or CDN is required. The landing page works with static files alone.

## Before a public release

1. Replace the source-preview download with signed, notarized macOS DMG (Apple Silicon and Intel) and code-signed Windows installer/portable EXE built on the actual platforms. Obtain an independent security and install audit. **No native binaries are included here.**
2. Update the disabled macOS/Windows cards only after binaries exist, installers have passed OS security checks and complete rollback/repair acceptance testing has been documented.
3. Review all third-party licences, attribution obligations and distribution permissions before release.
4. Use HTTPS for the download page. SHA-256 hashes, the change log, privacy notice and permissions list are now included; add the code-signing identities and a support channel.
5. Ensure the page does not promise guaranteed Zoom admission or error 1132 recovery.

## What visitors can access today

- Product overview and workflow preview.
- Source test ZIP, clearly labelled as a developer preview.
- Chromium extension source ZIP (for inspection and manual developer-mode installation).

## Suggested link from your website

`<a href="/tools/mipnp/">MiPnP+ PRO - Zoom Readiness</a>`

## Fill in before publishing
The policy pages contain highlighted placeholders such as `[Publisher legal name]`, `[privacy contact email]`, `[security contact email]`, `[Governing law]`, `[hosting provider]` and the licence choice. Replace every highlighted field in `privacy.html`, `terms.html` and `security.html`, and have the policies reviewed by a qualified adviser.

## Pointing downloads at GitHub Releases
When the signed DMG and EXE are on GitHub Releases, change the macOS and Windows cards' “coming soon” labels into FREE DOWNLOAD links to `https://github.com/OWNER/REPO/releases/latest`, using the same `class="textlink free-dl"` markup as the extension card.
