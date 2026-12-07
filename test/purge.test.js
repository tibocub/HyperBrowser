import test from 'brittle'
import fs from 'fs'
import path from 'path'
import os from 'os'
import process from 'process'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { userData, plan } from '../engine/purge.js'
import { tmpDir, eventually, within } from './helpers.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.join(HERE, '..', 'engine', 'cli.js')

/** Every variable a home folder is read from, pointed at a temp one: never the real data. */
const envFor = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), XDG_CONFIG_HOME: path.join(home, '.config') })

/** @returns {Promise<{ code: number, out: string }>} */
function run (home, ...args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, 'purge', ...args], { env: envFor(home) })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    child.on('exit', (code) => resolve({ code, out }))
  })
}

function write (file, text = 'x') {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

test('userData: Electron\'s path on each OS', (t) => {
  t.is(userData('win32', { APPDATA: path.join('h', 'Roaming') }, 'h'), path.join('h', 'Roaming', 'HyperBrowser'))
  t.is(userData('win32', {}, 'h'), path.join('h', 'AppData', 'Roaming', 'HyperBrowser'))
  t.is(userData('linux', { XDG_CONFIG_HOME: 'x' }, 'h'), path.join('x', 'HyperBrowser'))
  t.is(userData('linux', {}, 'h'), path.join('h', '.config', 'HyperBrowser'))
  t.is(userData('darwin', { XDG_CONFIG_HOME: 'x' }, 'h'), path.join('h', 'Library', 'Application Support', 'HyperBrowser'))
})

test('purge: a dry run deletes nothing; --yes all the app\'s data but the projects; refused while the app runs', async (t) => {
  t.timeout(60000)
  const home = tmpDir(t, 'home')
  const data = userData(process.platform, envFor(home), home)
  const files = ['identities.json', 'engine/cores/a', '0123456789abcdef/index/LOCK', 'Partitions/site-x/Cookies', 'Local Storage/leveldb/1.log', 'Cache/data_0', 'selftest-42/engine/x', 'i2p-router/netDb/r']
  for (const f of files) write(path.join(data, f))
  write(path.join(home, '.hyperbrowser', 'cores', 'a'))
  const project = path.join(home, 'Documents', 'HyperBrowser', 'site', 'index.html')
  write(project)

  const dry = await run(home)
  t.is(dry.code, 0, dry.out)
  for (const top of ['identities.json', 'engine', 'Partitions', 'Local Storage', 'Cache', 'selftest-42', 'i2p-router']) t.ok(dry.out.includes(`delete: ${path.join(data, top)}`), top)
  t.ok(dry.out.includes(`delete: ${path.join(home, '.hyperbrowser')}`), 'the CLI engine folder')
  t.ok(/nothing deleted: add --yes/.test(dry.out))
  for (const f of files) t.ok(fs.existsSync(path.join(data, f)), 'kept: ' + f)

  const unlock = await lock(t, data)
  const refused = await run(home, '--yes')
  t.is(refused.code, 1, refused.out)
  t.ok(/refused: HyperBrowser is running/.test(refused.out))
  t.ok(fs.existsSync(path.join(data, 'identities.json')), 'nothing deleted')
  await unlock()

  const done = await run(home, '--yes')
  t.is(done.code, 0, done.out)
  t.alike(fs.readdirSync(data), [], 'the data folder is empty')
  t.absent(fs.existsSync(path.join(home, '.hyperbrowser')), 'the CLI engine folder deleted')
  t.ok(fs.existsSync(project), 'the projects are not touched')
  t.ok(/nothing to delete/.test((await run(home, '--yes')).out), 'again: nothing')
})

test('purge --helper: keeps the I2P key and the config, --all deletes them; refused while the helper runs', async (t) => {
  t.timeout(60000)
  const home = tmpDir(t, 'home')
  const conf = path.join(home, '.config', 'hyperbrowser-helper.conf')
  write(conf, 'dir = ~/helper\n')
  const dir = path.join(home, 'helper')
  const key = path.join(dir, 'i2p-destination')
  for (const f of ['cores/a', 'index/LOCK', 'i2p-router/router.keys', 'circles.json']) write(path.join(dir, f))
  write(key, 'the-key')
  const app = path.join(userData(process.platform, envFor(home), home), 'identities.json')
  write(app)

  const dry = await run(home, '--helper')
  t.is(dry.code, 0, dry.out)
  t.ok(dry.out.includes(`keep:   ${key}`) && dry.out.includes(`keep:   ${conf}`), dry.out)
  t.ok(dry.out.includes(`delete: ${path.join(dir, 'cores')}`))

  write(path.join(dir, 'helper.pid'), String(process.pid)) // a live process: this one
  const refused = await run(home, '--helper', '--yes')
  t.is(refused.code, 1, refused.out)
  t.ok(/refused: the helper is running/.test(refused.out))
  t.ok(fs.existsSync(path.join(dir, 'cores')), 'nothing deleted')
  write(path.join(dir, 'helper.pid'), '999999999') // a stale one, after a crash

  const done = await run(home, '--helper', '--yes')
  t.is(done.code, 0, done.out)
  t.alike(fs.readdirSync(dir), ['i2p-destination'], 'only the I2P key left')
  t.is(fs.readFileSync(key, 'utf-8'), 'the-key')
  t.ok(fs.existsSync(conf), 'the config kept')
  t.ok(fs.existsSync(app), 'the app\'s data not touched')

  const all = await run(home, '--helper', '--all', '--yes')
  t.is(all.code, 0, all.out)
  t.absent(fs.existsSync(key) || fs.existsSync(conf), 'the key and the config deleted')

  // plan() only lists: it deletes nothing even if this check broke
  t.exception(() => plan({ helper: true, dir: os.homedir() }), /not a data folder/, 'never a home folder')
  t.exception(() => plan({ helper: true, dir: path.resolve('/') }), /not a data folder/, 'never a disk')
})

// Electron's single-instance lock, as a running HyperBrowser holds it.
async function lock (t, data) {
  if (process.platform !== 'win32') {
    const link = path.join(data, 'SingletonLock')
    fs.symlinkSync(`host-${process.pid}`, link)
    return async () => fs.unlinkSync(link)
  }
  // Node opens files shared: another process holds it unshared, as Chromium does
  const file = path.join(data, 'lockfile').replace(/'/g, "''")
  const child = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${file}', 'OpenOrCreate', 'ReadWrite', 'None'); 'held'; Start-Sleep 60`])
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  const exited = new Promise((resolve) => child.on('exit', resolve))
  t.teardown(() => { child.kill(); return within(exited, 5000) })
  t.ok(await eventually(() => out.includes('held'), 20000, 100), 'the lock is held')
  return async () => {
    child.kill()
    await within(exited, 5000)
    fs.rmSync(path.join(data, 'lockfile'), { force: true })
  }
}
