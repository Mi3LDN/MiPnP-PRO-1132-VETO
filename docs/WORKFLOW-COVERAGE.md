# Platform workflow coverage

This technical register identifies supported, user-authorised, deferred and unsupported procedures. The application records the actual result of each task, rather than assuming every documented operation ran.

## macOS

Installation detection, process state, active interface, VPN, media readiness, protected cache/Zoom-state backups, permitted resets, DNS refresh and official-update preparation. Nonstandard process identity and network-address changes are excluded from unattended execution.

## Windows

Installation and update detection, service and system diagnostics, safe maintenance and reports. Helper-user administration is not part of this build.

## Browsers

Chromium extension clears only Zoom-origin cookies and site data after permission. Browser-only web preflight cannot perform local application repairs.

## Release gate

Physical device acceptance and signed installers are still required. No skipped or deferred operation may appear as a completed repair.
