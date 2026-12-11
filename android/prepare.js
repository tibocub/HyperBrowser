#!/usr/bin/env node
// node android/prepare.js, then ./gradlew assembleDebug in android/.
// Makes what Gradle packs: the two worklet bundles, their native addons, the shell's page.
// bare-kit itself comes from JitPack (app/build.gradle).
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))
const main = path.join(HERE, 'app', 'src', 'main')
const assets = path.join(main, 'assets')
const out = path.join(HERE, 'build', 'js')
const app = path.join(out, 'app')
const vendor = path.join(out, 'vendor')
const SKIP = new Set(['.git', '.claude', '.specify', '.github', 'node_modules', 'test', 'tests', 'docs', 'specs', 'perf', 'bench', 'examples', 'out', 'tmp', '.data', 'target'])
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })
const copy = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) || src === from })

// the sibling repos, copied as scripts/build.js does
function vendorOf (dir, done = new Set()) {
  const deps = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')).dependencies || {}
  for (const spec of Object.values(deps)) {
    if (!spec.startsWith('file:')) continue
    const real = fs.realpathSync(path.resolve(dir, spec.slice(5)))
    if (done.has(real)) continue
    done.add(real)
    copy(real, path.join(vendor, path.basename(real)))
    vendorOf(real, done)
  }
}

fs.rmSync(vendor, { recursive: true, force: true })
for (const d of ['engine', 'shell']) { fs.rmSync(path.join(app, d), { recursive: true, force: true }); copy(path.join(ROOT, d), path.join(app, d)) }
fs.rmSync(path.join(app, 'android'), { recursive: true, force: true })
copy(path.join(HERE, 'js'), path.join(app, 'android', 'js'))
vendorOf(ROOT)
const dependencies = {}
for (const [name, spec] of Object.entries(pkg.dependencies)) {
  if (name !== 'pear-runtime') dependencies[name] = spec.startsWith('file:') ? 'file:../vendor/' + path.basename(spec.slice(5)) : spec
}
Object.assign(dependencies, { 'pear-runtime-updater': '^3.5.0', corestore: '^7.9.1' })
fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, type: 'module', imports: pkg.imports, dependencies, devDependencies: { 'bare-pack': '^3.4.0', 'bare-link': '^5.0.0' } }, null, 2))
// from scratch: npm keeps an installed copy of a sibling whose version didn't change, however its code did
fs.rmSync(path.join(app, 'node_modules'), { recursive: true, force: true })
fs.rmSync(path.join(app, 'package-lock.json'), { force: true })
run('npm', ['install', '--install-links', '--no-audit', '--no-fund', '--loglevel=error'], app)

for (const d of [assets, path.join(main, 'addons')]) fs.rmSync(d, { recursive: true, force: true })
fs.mkdirSync(assets, { recursive: true })
for (const name of ['host', 'updater']) run('npx', ['bare-pack', '--host', 'android-arm64', '--linked', '--out', path.join(assets, name + '.bundle'), 'android/js/' + name + '.js'], app)
run('npx', ['bare-link', '--host', 'android-arm64', '--out', path.join(main, 'addons'), 'android/js/addons.js'], app)

// the addons link libc++, which bare-kit's package does not carry: from the NDK
const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Android', 'Sdk')
const ndk = process.env.ANDROID_NDK_HOME || path.join(sdk, 'ndk', fs.readdirSync(path.join(sdk, 'ndk')).sort().pop())
fs.copyFileSync(path.join(ndk, 'toolchains', 'llvm', 'prebuilt', os.platform() + '-x86_64', 'sysroot', 'usr', 'lib', 'aarch64-linux-android', 'libc++_shared.so'), path.join(main, 'addons', 'arm64-v8a', 'libc++_shared.so'))

const ui = path.join(assets, 'ui')
fs.cpSync(path.join(ROOT, 'shell', 'ui'), ui, { recursive: true, filter: (f) => !/(\.d\.ts|jsconfig\.json)$/.test(f) })
fs.cpSync(path.join(ROOT, 'shell', 'icons'), path.join(ui, 'icons'), { recursive: true })
const icons = fs.readdirSync(path.join(ROOT, 'shell', 'icons')).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4))
const read = (f) => fs.readFileSync(f, 'utf-8')
fs.writeFileSync(path.join(assets, 'ui-shim.js'), 'const ICONS = ' + JSON.stringify(icons) + ';\n' + read(path.join(HERE, 'js', 'ui-shim.js')))
fs.writeFileSync(path.join(assets, 'site-preload.js'), read(path.join(HERE, 'js', 'site-shim.js')).replace('    PRELOAD\n', () => read(path.join(ROOT, 'shell', 'site-preload.cjs'))).replace('  DIRS\n', () => '  ;((module) => {\n' + read(path.join(ROOT, 'shell', 'dirs-page.cjs')) + '\n    module.exports(window, (msg) => electron.ipcRenderer.invoke("dir", msg))\n  })({})\n'))
// the default theme, fonts inlined as views.js does. Desktop adds it as a user stylesheet (the page's CSS always wins): a
// cascade layer is the same for a page's unlayered CSS
const fonts = path.join(ROOT, 'shell', 'ui', 'fonts')
const theme = read(path.join(ROOT, 'shell', 'ui', 'theme.css')).replace(/url\(fonts\/([\w.-]+)\)/g, (m, f) => 'url(data:font/woff2;base64,' + fs.readFileSync(path.join(fonts, f)).toString('base64') + ')')
fs.writeFileSync(path.join(assets, 'theme.js'), read(path.join(HERE, 'js', 'theme.js')).replace('THEME_CSS', () => JSON.stringify('@layer hb-theme {\n' + theme + '\n}')))
fs.copyFileSync(path.join(HERE, 'js', 'guard.js'), path.join(assets, 'guard.js'))
fs.copyFileSync(path.join(HERE, 'js', 'controller.js'), path.join(assets, 'controller.js'))
fs.copyFileSync(path.join(ROOT, 'shell', 'preset.json'), path.join(assets, 'preset.json'))

console.log('\nready: cd android && ./gradlew assembleDebug')
