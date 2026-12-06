# Emerald Android app

The Android app is a Trusted Web Activity (TWA): the live site
`https://www.emeraldworkspace.com` opened full-screen in Chrome, packaged for
Google Play with Google's Bubblewrap tool. App code does not live here; every
website deploy updates the app too. Only the app shell (name, icon, colors,
version) is configured, in `twa-manifest.json`; the Gradle project beside it
is generated from that file by Bubblewrap (`bubblewrap update`).

- Package name: `com.emeraldworkspace.app` (permanent once published).
- Opens at `/?utm_source=android-app`.
- Uses Java 21 (`JAVA_HOME`) and the Android SDK in `%LOCALAPPDATA%\Android\Sdk`.

## Signing key (keep it private)

`emerald-upload.keystore` is the upload key Google Play uses to accept new
versions. It and its password must never be committed or uploaded to the site
(`.gitignore` excludes `*.keystore`, `*.jks` and `android/app-release*`). Keep a
backup copy somewhere safe, such as a password manager. With Play App Signing,
Google holds the real app signing key, and a lost upload key can be reset
through Play Console support.

## Build

Open this folder in Android Studio (File → Open → `android`). Then:

- Test on a phone: plug it in with USB debugging on and press Run.
- Play upload: Build → Generate Signed App Bundle / APK → Android App Bundle,
  key store `emerald-upload.keystore`, alias `emerald-upload`, variant
  `release`. The signed file lands in `app/release/app-release.aab`.

`bubblewrap build` expects the SDK's old `tools` folder layout, so it fails
with "The provided androidSdk isn't correct" on current SDKs; build with
Android Studio or `gradlew.bat bundleRelease` (unsigned) instead.

The SDK (`%LOCALAPPDATA%\Android\Sdk`), emulator images (`~\.android`) and
Gradle cache (`~\.gradle`) live in `A:\AndroidData`; the C: paths are links.

## Linking the app to the site (Digital Asset Links)

Without this file, the app shows a browser address bar at the top.
It currently lists only this computer's Android Studio debug key (for testing
with Run); add Play's app signing fingerprint before release, then remove the
debug one.
`frontend/public/.well-known/assetlinks.json` must list the SHA-256
fingerprint of **Play's app signing key**. Find it in Play Console under
Test and release → App integrity → App signing. To test a locally built APK
before Play, also add the upload key's fingerprint
(`npx @bubblewrap/cli fingerprint list`). Deploy the frontend after changing it.

## Releasing an update

Only needed when the shell changes (icon, name, colors): raise `appVersionCode`
and `appVersionName` here, then `npx @bubblewrap/cli update` and `build`.
Normal website changes reach the app without a new release.
