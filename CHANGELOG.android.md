# Android changelog

## Unreleased: projector compatibility

- Render wings and fuselages on older Android WebViews without Canvas roundRect.
- Keep glyph rotation from leaking into later frames if a canvas operation fails.

- Reset the canvas transform at the start of each frame and disable Pi keyboard
  calibration shortcuts on Android.
- Add optional software canvas rendering for projector WebViews with visual glitches.

## Initial standalone port

- Bundle the original sky renderer and settings with a native Android TV / phone shell.
- Store settings on the device and support manual coordinates and airport codes.
- Poll adsb.fi directly, recover with backoff, and enrich routes when available.
- Package airport/runway data and calculate the solar system and stars locally;
  fetch and cache ISS orbital elements independently.
- Add immersive display/screen-on and remote settings navigation.
- Add reproducible APK build, artifact validation, and release signing workflow.
- Keep boot-to-app device-specific; installation and projector performance require testing.
