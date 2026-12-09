# Hyperscape for Android

A Kotlin shell (WebViews, dialogs, installing) around the same engine and UI as the desktop app. The shell's logic
runs as JS in a Bare worklet next to the engine (`js/host.js`); the pages in `shell/ui` and `sites/` are the
desktop's, unchanged.

```bash
cd android
node prepare.js          # bundles the worklets and their native addons from this repo and its sibling repos
./gradlew assembleDebug  # app/build/outputs/apk/debug/app-debug.apk
```

Releases are signed from `KEYSTORE_FILE` (see `app/build.gradle`) and updated over Pear like the desktop builds.
The to-do list is in the root [README](../README.md#android).
