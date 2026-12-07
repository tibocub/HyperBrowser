// The guarded run must pass every check; the control run (--no-guards) must fail, exactly where a guard does the work.
import test from 'brittle'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON = createRequire(import.meta.url)('electron')

function selftest (...args) {
  return run(['.', ...(args.includes('--framecheck') ? [] : ['--selftest']), ...args])
}

const run = (args, ms) => launch(args, ms).done

function launch (args, ms = 120000) {
  const p = spawn(ELECTRON, args, { cwd: ROOT })
  let out = ''
  const waiters = []
  const add = (d) => {
    out += d
    for (const w of waiters.filter((w) => out.includes(w.text))) w.resolve()
  }
  p.stdout.on('data', add)
  p.stderr.on('data', add)
  const timer = setTimeout(() => p.kill(), ms)
  const done = new Promise((resolve) => p.on('exit', (code) => { clearTimeout(timer); resolve({ code, out }) }))
  const saw = (text) => Promise.race([done, new Promise((resolve) => { if (out.includes(text)) resolve(); else waiters.push({ text, resolve }) })])
  return { done, saw }
}

const fails = (out) => out.split('\n').filter((l) => l.startsWith('FAIL ')).map((l) => l.replace(/^FAIL \S+\s+/, '').trim())

test('the self-test passes with the guards on', { timeout: 150000 }, async (t) => {
  const { code, out } = await selftest()
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('SELFTEST PASS'))
  t.is(code, 0)
})

test('the control run (guards off) fails where our guards work', { timeout: 150000 }, async (t) => {
  const { code, out } = await selftest('--no-guards')
  const failed = new Set(fails(out))
  t.ok(out.includes('SELFTEST FAIL'))
  t.is(code, 1)
  for (const check of [
    "other site's files: <script src=hyper://<other>/probe.js> doesn't run",
    'no web: <img src=https://...> fails to load (needs internet to mean anything)',
    'the page names no space: hyper.subspace(<other site>) is refused',
    'the page names no space: hyper.instance(<other site>) is refused',
    'people: opening a chat without a click opens nothing',
    'people: a friend request the person refused is NOT_ALLOWED',
    'hyper.people: nothing opened without a click',
    'hyper.people: a request the person refused sent nothing',
    'apps: installing a site without a click installs nothing',
    'apps: opening a site without a click opens nothing',
    'hyper.apps: nothing installed or opened without a click',
    "hyper.apps: a click and the person's no install nothing",
    "a page can't stop another page's subscription",
    "notifications: a page's viewing can't mark another app's conversation read",
    "notifications: a page can't read another app's counts",
    "notifications: a page can't read another app's follows",
    "notifications: a page can't remove another app's follow",
    "notifications: a page can't follow another app's places",
    "notifications: a page doesn't hear another app's counts",
    'copies: hyper.subspace(<other site>).copies() is refused',
    'circles: joining without a click joins nothing',
    "copies: a page can't read another app's instance's copies",
    "rotateKey: a page can't change another app's instance's key",
    "secure: a page can't renew another app's instance",
    "trimHistory: a page can't trim another app's instance",
    "circles: a click and the person's Not now join nothing"
  ]) t.ok(failed.has(check), 'fails without guards: ' + check)
})

test('the frame: no OS frame, no app menu, sites under the bars', { timeout: 150000 }, async (t) => {
  const { code, out } = await selftest('--framecheck')
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('FRAMECHECK PASS'))
  t.is(code, 0)
})

test('a site reaches nothing but hyper://: no request, socket or name lookup', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/leaks.js'])
  const contacts = out.split('\n').filter((l) => l.startsWith('CONTACT '))
  t.ok(out.includes('LEAKS NONE'), contacts.join('; '))
  t.is(code, 0)
  const control = await run(['shell/selftest/leaks.js', '--no-guards'])
  for (const probe of ['fetch', 'websocket', 'webtransport', 'stun', 'turn', 'lookup dns-prefetch.leakprobe.test', 'lookup turn.leakprobe.test']) {
    t.ok(control.out.includes('CONTACT ' + probe + ' '), 'reaches without guards: ' + probe)
  }
})

test('the textures: whole device pixels at 100, 125, 150 %, still when the page scrolls', { timeout: 150000 }, async (t) => {
  for (const scale of ['1', '1.25', '1.5']) {
    const { code, out } = await run(['shell/selftest/pixels.cjs', '--force-device-scale-factor=' + scale])
    t.is(fails(out).length, 0, scale + ': ' + fails(out).join('; '))
    t.ok(out.includes('PIXELS PASS'), scale)
    t.is(code, 0)
  }
})

test('the theme app components: three breakpoints, light and dark, menu keys, other apps unchanged', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/layout.cjs'])
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('LAYOUT PASS'))
  t.is(code, 0)
})

test('the Files app on its mock: every screen at phone, tablet and desktop widths, light and dark, 10 000 entries', { timeout: 600000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/files.cjs'], 300000) // about two minutes on its own
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('FILES PASS'))
  t.is(code, 0)
})

test('the bytes the viewer plays in the real shell: audio plays and seeks, a picture shows, a range is answered 206, a token of another site is nothing', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/media.cjs'])
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('MEDIA PASS'))
  t.is(code, 0)
})

test('the PDF viewer in the real shell: PDF.js from the app folder opens a file by ranges, draws and finds text, and saves', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/pdf.cjs'])
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('PDF PASS'))
  t.is(code, 0)
})

test('the Chat app on its stub: phone sizes show the list or the conversation, 44px menus, Back, Enter on touch', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/chat.cjs'])
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('CHAT PASS'))
  t.is(code, 0)
})

test('the shell page on made-up state at phone sizes: three-button bar, tab sheet, desktop that flows, dialogs that fit, 44px targets, wide unchanged', { timeout: 150000 }, async (t) => {
  const { code, out } = await run(['shell/selftest/shell.cjs'])
  t.is(fails(out).length, 0, fails(out).join('; '))
  t.ok(out.includes('SHELL PASS'))
  t.is(code, 0)
})

test('the tray: closing keeps it running, a second launch shows it, Quit ends it; turned off, closing quits', { timeout: 300000 }, async (t) => {
  const tmp = process.env.HG_TEST_TMP || os.tmpdir()
  fs.mkdirSync(tmp, { recursive: true })
  const profile = fs.mkdtempSync(path.join(tmp, 'hb-tray-'))
  t.teardown(() => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }))
  const user = '--user-data-dir=' + profile

  const first = launch(['.', user, '--traycheck', 'quit'])
  await first.saw('TRAYCHECK WAITING')
  const second = await run(['.', user])
  t.is(second.code, 0, 'the second launch ends by itself')
  t.absent(second.out.includes('engine up'), 'without starting a second engine')
  const one = await first.done
  t.is(fails(one.out).length, 0, fails(one.out).join('; '))
  t.ok(one.out.includes('TRAYCHECK QUIT'))
  t.is(one.code, 0, "the tray's Quit ends the process")

  // the same data folder: an engine left running by the first would hold it, and this one couldn't start
  const two = await run(['.', user, '--traycheck', 'off'])
  t.ok(two.out.includes('engine up'), 'the engine starts again on the same folder')
  t.is(fails(two.out).length, 0, fails(two.out).join('; '))
  t.ok(two.out.includes('TRAYCHECK CLOSE'))
  t.is(two.code, 0, 'with the setting off, closing the window ends the process')
  t.is(JSON.parse(fs.readFileSync(path.join(profile, 'shell.json'), 'utf-8')).settings.tray, false, 'the setting is remembered')
})

test('identities: a switch leaves nothing of the first running, storage stays with its identity, a delete takes one only, a phrase restores it', { timeout: 300000 }, async (t) => {
  const tmp = process.env.HG_TEST_TMP || os.tmpdir()
  fs.mkdirSync(tmp, { recursive: true })
  const profile = fs.mkdtempSync(path.join(tmp, 'hb-ids-'))
  t.teardown(() => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }) } catch {} }) // Chromium may hold a file a moment after exit (EPERM)
  const user = '--user-data-dir=' + profile
  const one = await run(['.', user, '--identitycheck', 'run'])
  t.is(fails(one.out).length, 0, fails(one.out).join('; '))
  t.ok(one.out.includes('IDENTITYCHECK PASS'))
  t.is(one.code, 0)
  const left = /IDENTITYCHECK LEFT (.+)/.exec(one.out)?.[1].trim()
  t.ok(left)
  const two = await run(['.', user, '--identitycheck', 'sweep'])
  t.is(two.code, 0)
  t.absent(fs.existsSync(left), "the next start sweeps the deleted identity's session folder")
  t.ok(fs.existsSync(path.join(profile, 'Partitions', 'site-idcheck')), "and keeps Main's")
  t.is(JSON.parse(fs.readFileSync(path.join(profile, 'identities.json'), 'utf-8')).list.length, 2, 'Main and the restored one')
})

test('anonymous identities through the frame: the checkbox, the timing warning, "Connecting to I2P…", the mark, the I2P settings (SAM stand-in)', { timeout: 300000 }, async (t) => {
  const tmp = process.env.HG_TEST_TMP || os.tmpdir()
  fs.mkdirSync(tmp, { recursive: true })
  const profile = fs.mkdtempSync(path.join(tmp, 'hb-i2p-'))
  t.teardown(() => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }) } catch {} })
  const r = await run(['.', '--user-data-dir=' + profile, '--identitycheck', 'i2p'])
  t.is(fails(r.out).length, 0, fails(r.out).join('; '))
  t.ok(r.out.includes('I2PCHECK PASS'), r.out.split(/\r?\n/).filter((l) => l.includes('i2p')).join(' / '))
  t.is(r.code, 0)
  const file = path.join(profile, 'identities.json')
  const saved = JSON.parse(fs.readFileSync(file, 'utf-8'))
  saved.current = saved.list.find((/** @type {{ anonymous?: boolean }} */ i) => i.anonymous).id
  fs.writeFileSync(file, JSON.stringify(saved))
  const start = await run(['.', '--user-data-dir=' + profile, '--identitycheck', 'i2p-start'])
  t.ok(start.out.includes('I2PSTART PASS'), 'started on an anonymous identity, the app stays open')
})
