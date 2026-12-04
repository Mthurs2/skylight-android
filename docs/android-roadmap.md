# Android port roadmap

## Decisions

- Preserve the upstream React/Vite interface and 2D Canvas, astronomy-engine
  and satellite.js. The packaged build substitutes local config/stream and API
  adapters without changing how desktop deployments connect to the Node server.
- Capacitor was considered. This port needs only packaged assets, a small
  explicit HTTPS provider allowlist, immersive TV lifecycle, and key handling.
  A native Java WebView wrapper is smaller and avoids placing a general-purpose
  JavaScript bridge or HTTP server on inexpensive projector hardware.
- Keep airport data local, sharded and checksum-pinned. Use no Android hardware
  permissions other than Internet. Do not expose a listener on the LAN or commit
  credentials. Use a stable release key only through the CI signing environment.
- Leave any firmware-specific or device-owner kiosk setup off by default.

## Work and verification gates

- [x] Audit upstream 3656b4d (MIT); choose a renderer-preserving seam.
- [x] Build local persistent settings, direct aircraft data, ISS updates,
  optional route enrichment and local airport/runway lookup.
- [x] Add Android native wrapper and APK packaging workflow.
- [ ] Verify Android startup and location, calibration, persistence, focus,
  network recovery and keep-awake on actual Android 10+ and Android TV.
- [ ] Measure frame time/memory, network and thermals at 720p and 1080p
  on a 1–2 GB projector, including an overnight outage and cold boot.
- [ ] Verify availability of vendor auto-launch / kiosk on selected projector;
  only add an optional launcher integration where documented and tested.
- [ ] Publish tested signed beta from the GitHub fork with an upgrade check.
