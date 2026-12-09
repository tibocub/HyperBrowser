# Android

`android/` is a Kotlin shell around the same engine and pages as the desktop app. The shell's logic (tabs, the desktop,
permission questions, notifications) runs as JS in a Bare worklet next to the engine: `android/js/host.js`, standing in
for `shell/main.js` and `shell/frame.js`. Kotlin only does what needs Android: WebViews, dialogs, installing, the
foreground service that keeps the engine running.

What a page's calls do (the engine's answers, the permission questions, subscriptions, marking a conversation read) is
`shell/bridge.js`, the same module desktop's `shell/main.js` uses: a fix there fixes both. Each platform passes in what
differs, in `host.js` the question dialog, how an event reaches a tab and what a folder or file picker answers (nothing yet).
What is still `host.js`'s own copy of desktop's logic: the tabs and the desktop (`frame.js`), the notification list.

## Build and run

You need Node, a JDK 17+, the Android SDK (platform 36, build-tools 36.0.0) and NDK 26.1, with the siblings checked out as
in [CONTRIBUTING](../CONTRIBUTING.md). Put the SDK path in `android/local.properties` (`sdk.dir=...`) or `ANDROID_HOME`.

```bash
cd android
node prepare.js          # bundles the worklets (bare-pack), links their native addons (bare-link), copies shell/ui
./gradlew assembleDebug  # app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`prepare.js` reinstalls the engine's dependencies from scratch each time (npm keeps stale copies of the siblings
otherwise). arm64 only. A change in the engine or the siblings needs `prepare.js` again; one in `android/js/` too, as it
is bundled; Kotlin alone only needs Gradle.

## What differs from desktop

- **Site pages** are one WebView per tab on `https://<key>.hyper`, answered from the engine (`shouldInterceptRequest`),
  with the same CSP and with `guard.js` removing the network APIs a page could leak through.
- **The theme** (`shell/ui/theme.css`) is added to every page inside a CSS `@layer`, so the page's own CSS wins: desktop
  adds it as a user stylesheet, which a WebView cannot.
- **The engine starts with `waitOnline: false`** (a phone's swarm join takes tens of seconds); what is held opens at once.
- **Staying alive**: `KeepAlive` is a foreground service with a "Quit" action; without it Android freezes the engine and
  nothing arrives.

## Releases and updates

`.github/workflows/release.yml` builds `Hyperscape-Android.apk`; `.github/workflows/android.yml` checks every change to
`android/` or what it bundles still builds. Updates come over Pear like desktop's: `npm run release` puts the APK at
`by-arch/android-arm64/app/Hyperscape.apk` in the release folder, the app's updater (`android/js/updater.js`) fetches it
and Android installs it after the person's tap.

**The signing key.** Android only installs an update signed with the same key as the installed app, so the release key
must never change or be lost (back it up like the Pear key, see [packaging.md](packaging.md)).

```bash
keytool -genkeypair -v -keystore hyperscape.keystore -alias hyperscape -keyalg RSA -keysize 4096 -validity 36500
base64 -w0 hyperscape.keystore    # the value of the ANDROID_KEYSTORE_B64 secret
```

CI secrets: `ANDROID_KEYSTORE_B64`, `ANDROID_KEYSTORE_PASSWORD` (key and keystore share it), `ANDROID_KEY_ALIAS` (default
`hyperscape`). Locally: `KEYSTORE_FILE`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, then `./gradlew assembleRelease`. There is no
debug-key fallback on purpose: a release signed by accident with the wrong key could never update.
