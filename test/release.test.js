// The release folder `pear stage` takes: each build under by-arch/<platform>-<arch>/app, where each updater looks.
// Node only: scripts/release.js is a Node script.
import test from 'brittle'

if (typeof Bare !== 'undefined') {
  test('release folder: skipped on Bare (a Node script)', (t) => { t.pass('skipped on Bare') })
} else {
  const fs = (await import('fs')).default
  const os = (await import('os')).default
  const path = (await import('path')).default
  const { releaseFolder } = await import('../scripts/release.js')

  test('an APK is staged for the Android updater, next to the desktop builds', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-release-'))
    t.teardown(() => fs.rmSync(tmp, { recursive: true, force: true }))
    const apk = path.join(tmp, 'Hyperscape-Android.apk')
    const appImage = path.join(tmp, 'Hyperscape-Linux.AppImage')
    fs.writeFileSync(apk, 'apk')
    fs.writeFileSync(appImage, 'appimage')
    const pkg = { name: 'hyperscape', productName: 'Hyperscape', version: '1.2.3', upgrade: 'pear://x' }
    const dir = releaseFolder([appImage, apk], { out: path.join(tmp, 'out'), pkg })
    t.is(fs.readFileSync(path.join(dir, 'by-arch', 'android-arm64', 'app', 'Hyperscape.apk'), 'utf-8'), 'apk')
    t.is(fs.readFileSync(path.join(dir, 'by-arch', 'linux-x64', 'app', 'Hyperscape.AppImage'), 'utf-8'), 'appimage')
    t.is(JSON.parse(fs.readFileSync(path.join(dir, 'by-arch', '..', 'package.json'), 'utf-8')).version, '1.2.3')
  })
}
