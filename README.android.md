# Skylight for Android

A standalone projector build of [Skylight by Cameron Paczek](https://github.com/cpaczek/skylight).
The original renderer, astronomical calculations and settings are bundled in the APK.
No Pi, PC, Node process, local web server, account, radio, Docker, or Termux is needed
at runtime. The projector needs an internet connection for live traffic and ISS orbit updates.

## Installation and setup

1. Install the APK from this fork's GitHub Actions artifact or a tagged release.
   Unzip the Actions artifact first; the file inside ending in `.apk` is what you install.
   On Android 10+, your file manager or browser may need **Install unknown apps**
   permission. Enable it only for the app you use to open the APK and turn it off afterward.
2. Open **Skylight** from the launcher (**Skylight (debug)** for a CI or preview APK).
   On Android TV look in the Apps list; some projector launchers hide sideloaded apps.
   If necessary, use Android **Settings → Apps → Skylight → Open**, where available.
3. Open **Settings** from the sky display. The native shell also recognizes Menu
   and a long press of D-pad center in the sky view. Use the arrows and select
   on a remote, or touch on a phone. Settings edits are saved on this device.
4. Under **Location**, enter decimal latitude and longitude separated by a comma
   (negative for west/south), or an airport code. With a keyboard, press Enter.
   Import a runway overlay separately by entering the airport's ICAO or IATA code.
5. Under **Calibration**, adjust rotation, mirroring and projection mode.
   Return via **Back to sky**. Default polling is 5 seconds, and the canvas is capped
   at 30 FPS by default. For a slow projector, keep that cap or lower it, shorten trails
   and reduce the display radius.

## Follow an aircraft

On the sky display, enter an aircraft registration (for example, `N123AB`) or a
flight callsign (for example, `UPS5195`) in **Tail # or callsign** at the bottom right
and choose **Follow**. A callsign and tail number are different identifiers; enter
the callsign broadcast by the aircraft, which may differ from the airline's booking number. Skylight switches temporarily to Map view and updates the
center to the aircraft's live position, showing other traffic within the selected
radius around it. If the feed loses the aircraft, the last known area stays on screen
and the search retries. No fix is guaranteed for a parked, blocked or out-of-coverage
aircraft. Choose **Return to airport** or press the remote's **Back** button to return
to the exact saved center and projection, even if the center was entered as coordinates.

## Network use and limits

- [adsb.fi](https://adsb.fi/) supplies live aircraft for **personal, non-commercial**
  use. The app sends the configured search area (coordinates rounded in the request)
  and, while following, the entered registration or callsign. It backs off automatically when a provider denies or limits requests.
  Coverage, timeliness and destination availability vary. The app is not an air
  traffic navigation tool.
- Optional route enrichment uses [adsbdb](https://www.adsbdb.com/) with bounded
  requests and sends only aircraft callsigns. Destinations are database matches,
  not data transmitted by every aircraft.
- [CelesTrak](https://celestrak.org/) supplies orbital elements for the **ISS**.
  Skylight computes the position locally and caches the elements. Stars,
  constellations, the sun, moon, and planets are calculated or rendered locally.
- [OurAirports](https://ourairports.com/data/) public-domain airport and runway
  data is bundled and queried offline. The build verifies a pinned dataset.
- The Android build does not send the upstream anonymous usage ping.
  The Raspberry Pi radio mode, satellite catalog beyond the ISS, web geocoding,
  LAN controller, PTZ camera tracker and streaming/dashboard pages do not ship
  in the Android APK.

## Troubleshooting

- **Sky view rotates or flickers while Settings is stable:** Under **System**,
  enable **Projector compatibility mode** and use **Back to sky**. This asks
  WebView to render the canvas in software and caps rendering at 20 FPS.
  Some older WebViews can ignore the software hint. Enable **Overlays →
  On-screen HUD (display)** to see the saved `rot` angle while reproducing it.

- **No aircraft:** Verify coordinates, widen the radius near known traffic, and
  check the status line in Settings. Traffic may not be available indoors or
  outdoors in all regions because the feed depends on receiver coverage. Sky
  rendering can continue while the traffic connection retries.
- **No runways:** Check the code. Small airfields may not have surveyed runway
  endpoints. Import the airport you want rather than assuming the reference SFO overlay
  has been replaced just by changing latitude and longitude.
- **Blank screen:** First update Android System WebView or Chrome if supported.
  Generic firmware with no or very old WebView is not a verified target. Android 10+
  and the ability to install an arbitrary APK are separate requirements.
- **Sleep / power-on:** Skylight keeps the screen on while its window is foreground.
  Projector power-saving can override app behavior. Standard Android restricts
  launching activities from background boot receivers; automatic startup requires
  a supported vendor auto-launch setting or a separately configured kiosk/launcher.
  It is not guaranteed or silently enabled by this APK.
- Debug and tagged release packages have different application IDs and keep
  separate settings. Release upgrades must use the same signing key.

## Build and release

Requires JDK 17, Gradle 8.9, Android SDK platform 35 and Build Tools 35.0.0,
Node 22, pnpm 10.28.2, and Python 3. Set `ANDROID_HOME` to the SDK directory.
From the checkout root:

```sh
pnpm install --frozen-lockfile
python3 scripts/build-android-airports.py
pnpm -F web build:android
pnpm -F web typecheck
pnpm test
gradle -p android testDebugUnitTest assembleDebug
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`.
`adb install -r android/app/build/outputs/apk/debug/app-debug.apk` is optional
for development; it is not required to sideload manually.

The Android workflow uploads a debug APK on branch builds. To publish a tagged
APK, configure the `android-release` GitHub environment with
`ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and
`ANDROID_KEY_PASSWORD`. Back up the maintained release key outside GitHub; never
check it in. Tag the verified commit (for example `v0.1.0-beta.1`) once signing has
been configured. The workflow publishes a signed APK plus its SHA-256 digest.

## Target devices

Android 10+ is the minimum OS. The APK does not ship native libraries, so no
ARM32 or ARM64 split is needed. That does not certify any particular Android TV,
phone, or projector. Validate install, Wi-Fi recovery, D-pad focus, performance
at the intended resolution, and a cold power cycle on the real unit.

The YGSKK projector sold as ASIN B0F7RR3YC6 is **not verified**. The
[manufacturer page](https://ygskk.com/products/ygskk-mini-projector-wifi6-bluetooth-1080p-portable-home-theater)
lists a built-in app store and Android phone mirroring, but does not establish
the projector's Android version, WebView, memory, ABI, or arbitrary APK
installation. Get seller confirmation or a successful install test before buying
it for Skylight.

See [roadmap](docs/android-roadmap.md) and [changelog](CHANGELOG.android.md).
The upstream [MIT license](LICENSE) and copyright apply. Thanks to the original
Skylight contributors and data providers.
