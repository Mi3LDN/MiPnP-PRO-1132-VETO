# Native build & signing plan

Goal: produce a signed, notarised macOS DMG (Apple Silicon and Intel) and a signed Windows installer and portable EXE (x64 and ARM64) from CI, then run checks on physical devices before the website download cards are switched on.

## 0. Before anything else
- ~~Commit a lockfile~~ Done in 2.6: `package-lock.json` is committed and CI uses `npm ci`.
- **Decide the legal publisher name.** It will appear in macOS and Windows security prompts. It must match the organisation or individual the certificates are issued to.
- **Trademark review.** The product name and site use "Zoom" heavily. Get a legal opinion on the name and the "1132" branding before a public launch. The "Not affiliated with Zoom" footer helps but is not a full answer.

## 1. macOS
| Step | Detail |
|---|---|
| Account | Apple Developer Program (organisation enrolment needs a D-U-N-S number). |
| Certificate | **Developer ID Application** (signs the app). Export it as a .p12 for CI. |
| Entitlements | Done in 2.6: `build/entitlements.mac.plist` (allow-jit, camera, audio-input) is referenced from `package.json`. |
| Notarisation | Create an App Store Connect API key and add the secrets listed in section 3. The workflow passes `-c.mac.notarize=true` when they are present. |
| CI secrets | `CSC_LINK` (base64 .p12) and `CSC_KEY_PASSWORD`. Remove `CSC_IDENTITY_AUTO_DISCOVERY: false` and `hardenedRuntime=false` from the signed job. Keep an unsigned PR job. |
| Verify | `codesign --verify --deep --strict -vv "MiPnP+ PRO - 1132 VETO.app"`, `spctl -a -vv -t exec <app>`, `xcrun stapler validate <dmg>`, then open the DMG on a clean Mac that has never seen the app. |

## 2. Windows
Since June 2023, code-signing private keys must be held on hardware (an HSM or token). You can't put a .pfx in CI secrets any more. Pick one of these:
- **Azure Trusted Signing (cloud).** electron-builder 26 supports it through `build.win.azureSignOptions`. It's the cheapest option and works in CI. Check eligibility for your organisation and country first; it is limited.
- **Cloud HSM from a CA** (e.g. DigiCert KeyLocker, SSL.com eSigner). Uses an OV or EV certificate, signs via the vendor's tool or a custom `sign` hook, and works in CI.
- **Physical token** (OV/EV on a USB key). You sign locally after CI builds unsigned artefacts. This is the simplest to set up but manual.

SmartScreen: since 2024, new certificates, EV included, build reputation over time rather than getting instant trust. Expect "Windows protected your PC" warnings on early downloads and say so on the site.

Verify with `signtool verify /pa /v <exe>` and `Get-AuthenticodeSignature`. Install on a clean Windows 10 and Windows 11 x64 machine and on an ARM64 device.

## 3. CI (done in 2.6)
`.github/workflows/build.yml` already runs tests on pull requests and, on a `v*` tag, builds both platforms, signs them when the secrets below are present, and attaches the binaries plus `SHA256SUMS.txt` to a **draft** GitHub Release.
- macOS secrets: `MAC_CSC_LINK` (base64 .p12), `MAC_CSC_KEY_PASSWORD`, `APPLE_API_KEY` (.p8 contents), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.
- Windows: `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` only work for legacy file certificates. For Azure Trusted Signing or a cloud HSM, add `win.azureSignOptions` or a custom `sign` hook to `package.json` (see section 2).
- Done in 2.7.2: signing runs only in the `build` job, which uses the `release` environment; pull requests use a separate `pr-build` job with no secrets. Move the signing secrets above from repository secrets into **Settings → Environments → release**, and set its deployment rule to allow only `v*` tags.
- Still to do: pin actions to commit SHAs.

## 4. Physical-device acceptance (from RELEASE-CHECKLIST.md)
Test on at least macOS 13, macOS 15/26 Apple Silicon, macOS Intel, Windows 10 x64, Windows 11 x64 and Windows 11 ARM64:
- [ ] First launch: no installer opens and no dialog appears unprompted.
- [ ] Diagnostics complete, and the PDF, TXT and JSON reports open and are redacted.
- [ ] Cache refresh, then restore, works and leaves Zoom signing in normally.
- [ ] Advanced reset, then restore, works (expect a sign-out). Interrupt it halfway to check that rollback works.
- [ ] Opt-in update: an old Zoom build is updated through a verified installer. A tampered .pkg or .exe is rejected.
- [ ] Zoom running or in a meeting: every repair is refused.
- [ ] Organisation-managed Zoom: the updater refuses.
- [ ] Background monitoring on for 1 hour: no prompts, installers or Zoom launches.
- [ ] Extension: with a Zoom tab open, cleanup completes. On other sites the button stays disabled.

## 5. Publishing
1. Publish the draft GitHub Release. The website's extension and checksum buttons already link to `releases/latest/download/…`, so they work as soon as a release is published. Then switch the macOS and Windows cards from "Native installer not released" to download buttons pointing at the release assets.
2. Privacy notice: done (`PRIVACY.md`, `website/privacy.html`). Still to fill in before release: the publisher name, address, privacy contact email and hosting details marked in `website/privacy.html`.
3. Serve the site over HTTPS only. Consider publishing the extension through the Chrome Web Store rather than as a developer-mode zip.
4. Licence: done. The source is MIT (`LICENSE`, `package.json`).
5. Security reports: `SECURITY.md` points at GitHub private vulnerability reporting. Turn it on under **Settings → Security → Private vulnerability reporting**, or the link shows an error.
