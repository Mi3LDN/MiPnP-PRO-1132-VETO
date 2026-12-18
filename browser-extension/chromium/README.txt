MiPnP+ PRO 1132 VETO - Zoom Site Reset (Chromium extension)

This is a locally loadable source extension, not a published or verified store build.

Supported source targets: Chrome 114+, Chromium-based Edge and Brave.
This extension has not been physically acceptance-tested in those browsers.
No Firefox or Safari release is included.

1. Open chrome://extensions, edge://extensions or Brave's extensions page.
2. Enable Developer Mode and choose Load unpacked.
3. Select this entire chromium folder.
4. Open a HTTPS Zoom tab (zoom.us or zoom.com, including subdomains).
5. Click the extension icon and press FIX ZOOM SITE DATA.

The extension then removes Zoom-domain cookies and clears localStorage,
sessionStorage, Cache API and IndexedDB for the current Zoom origin when
browser APIs allow. It does not clear unrelated sites or send telemetry.
Clearing Zoom data signs you out. Removed data cannot be restored by uninstalling.
It does not guarantee recovery from error 1132.
