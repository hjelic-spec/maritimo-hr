# Project Notes

## Build Checklist (Android AAB)

Before delivering a built AAB, always verify:

1. **Web assets synced**: Copy updated web files (index.html, app.js, styles.css) to `www/` folder, then run `npx cap sync android` — Capacitor uses `www/` as webDir, not the project root.
2. **Version consistency**: Ensure versionName and versionCode match across:
   - `android/app/build.gradle` (versionCode, versionName)
   - `index.html` AND `www/index.html` (Info tab display)
3. **versionCode**: Must be higher than any previously uploaded to Google Play. Check Google Play Console for the latest used code before building.
4. **Widget code**: Removed as of v2.2.2. Do not re-add.
5. **Signing**: AAB must be signed with `maritimo-upload.jks` (config in `android/keystore.properties`, not in git).
6. **minSdkVersion**: Must be 24+ (Google Play requirement).
