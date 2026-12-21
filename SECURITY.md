# Security policy

## Reporting a vulnerability
Report it privately through GitHub: [Report a vulnerability](https://github.com/Mi3LDN/MiPnP-PRO-1132-VETO/security/advisories/new) (Security tab → Advisories → Report a vulnerability). Include steps to reproduce. Please do not open a public issue or disclose the problem until a fix is released. We aim to acknowledge reports within 5 working days.

## Verifying downloads
Every release includes `SHA256SUMS.txt`.
- macOS: `shasum -a 256 <file>`
- Windows (PowerShell): `Get-FileHash <file> -Algorithm SHA256`

The result must match the published line. The 3.0.1 preview is unsigned on both platforms and is not notarised by Apple. A matching checksum confirms file integrity, not publisher identity.

## Built-in protections
- Zoom installers are downloaded only from Zoom and opened only if signed by Zoom (Apple Team ID `BJ4HAAB9B3` and Gatekeeper on Mac; Authenticode organisation check on Windows).
- Repairs only touch allowlisted Zoom locations, refuse symbolic links and back up first, with rollback on failure.
- Background scans are read-only.
- The renderer is sandboxed with context isolation and a strict Content Security Policy. The local browser mode binds to 127.0.0.1, checks the Host header and requires a per-session token.
