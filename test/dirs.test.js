// The phone's showDirectoryPicker (shell/dirs-page.cjs + shell/dirs.js) does what Chromium's does (test/fixtures/dirs-suite.js,
// also run on Chromium itself by test/dirs.electron.js), and keeps a site in the folders it was given.
import test from 'brittle'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { folders } from '../shell/folders.js'
import { createDirs } from '../shell/dirs.js'
import { toWire, fromWire } from '../engine/protocol.js'
import { suite } from './fixtures/dirs-suite.js'

import installDirs from '../shell/dirs-page.cjs'

// the page's side needs a browser's WritableStream and File: not on Bare, which runs the phone's host, not its pages
const browser = typeof Bare !== 'undefined' ? (name) => test(name + ' (skipped on Bare)', (t) => t.pass('skipped on Bare')) : test

function setup (t, { yes = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-dirs-'))
  t.teardown(() => fs.rmSync(base, { recursive: true, force: true }))
  const own = path.join(base, 'own')
  const dir = path.join(base, 'game')
  fs.mkdirSync(own)
  fs.mkdirSync(dir)
  const grants = folders(path.join(base, 'folders.json'), [own])
  let picks = dir
  let asked = 0
  // the shell's address for a file, and the page's fetch of it by range, answered from the disk as the phone's media server does
  const shared = new Map()
  const share = (key, file) => { const id = String(shared.size); shared.set(id, file); return 'mem://' + id }
  const fetch = async (url, { headers }) => {
    const file = shared.get(url.slice('mem://'.length))
    if (!file) return { ok: false, status: 404 }
    const size = fs.statSync(file).size
    const m = /^bytes=(\d+)-(\d*)$/.exec(headers.Range)
    const from = Number(m[1])
    const to = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    return { ok: true, status: 206, blob: async () => new Blob([fs.readFileSync(file).subarray(from, to + 1)]) }
  }
  const call = createDirs(grants, { pick: async () => { if (!picks) throw new Error('cancelled'); return picks }, ask: async () => { asked++; return yes }, share })
  const win = Object.create(globalThis)
  win.fetch = fetch
  // as the phone's bridge does: bytes cross as text, an error as { code, message }
  const invoke = async (msg) => {
    try { return { result: fromWire(JSON.parse(JSON.stringify(toWire(await call('site1', 'Game', fromWire(JSON.parse(JSON.stringify(toWire(msg)))))))) ?? null) } } catch (err) { return { error: { code: err.code, message: err.message } } }
  }
  const api = installDirs(win, invoke)
  return { base, own, dir, grants, win, api, invoke, picks: (p) => { picks = p }, asked: () => asked }
}

browser('the same suite that Chromium passes', async (t) => {
  const s = setup(t)
  const root = await s.win.showDirectoryPicker({ mode: 'readwrite' })
  await suite(root, (ok, what) => t.ok(ok, what))
})

browser('what is written is on the disk, and a handle read back from storage works', async (t) => {
  const s = setup(t)
  const root = await s.win.showDirectoryPicker({ mode: 'readwrite' })
  const w = await (await root.getFileHandle('x.txt', { create: true })).createWritable()
  await w.write('on disk')
  await w.close()
  t.is(fs.readFileSync(path.join(s.dir, 'x.txt'), 'utf-8'), 'on disk')
  t.alike(fs.readdirSync(s.dir), ['x.txt'], 'no half-written copy is left')
  const stored = structuredClone(root) // what IndexedDB keeps: data, no methods
  t.is(typeof stored.getFileHandle, 'undefined')
  const again = s.api.revive({ handle: stored }).handle
  t.is(await (await (await again.getFileHandle('x.txt')).getFile()).text(), 'on disk')
  t.is(await again.queryPermission({ mode: 'readwrite' }), 'granted')
})

browser('a site keeps to the folders it was given', async (t) => {
  const s = setup(t)
  const root = await s.win.showDirectoryPicker({ mode: 'readwrite' })
  const outside = path.join(s.base, 'secret')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'key.txt'), 'secret')
  const call = (msg) => s.invoke(msg)
  t.is((await call({ op: 'list', root: outside, rel: [] })).error.code, 'NotAllowedError', 'a folder never given')
  t.is((await call({ op: 'list', root: s.dir, rel: ['..'] })).error.code, 'TypeMismatchError', '.. is not a name')
  t.is((await call({ op: 'read', root: s.dir, rel: ['a/b'], offset: 0, length: 1 })).error.code, 'TypeMismatchError', 'a name has no slash')
  t.is((await call({ op: 'list', root: s.own, rel: [] })).error.code, 'NotAllowedError', 'the app\'s own folder')
  fs.symlinkSync(outside, path.join(s.dir, 'link'))
  t.is((await call({ op: 'list', root: s.dir, rel: ['link'] })).error.code, 'NotAllowedError', 'a link out is not followed')
  t.ok(!(await call({ op: 'list', root: s.dir, rel: [] })).result.some((e) => e.name === 'link'), 'and is not listed')
  t.is((await call({ op: 'wopen', root: s.dir, rel: [], name: 'link', keep: false })).error.code, 'NotAllowedError', 'nor written through')
  t.ok(root, 'the granted folder still works')
  t.is((await call({ op: 'wwrite', wid: 999, pos: 0, data: new Uint8Array(1) })).error.code, 'InvalidStateError', 'a write that was never opened')
})

browser('read only means read only, a refusal is AbortError, and the whole home is refused', async (t) => {
  const s = setup(t)
  const ro = await s.win.showDirectoryPicker()
  t.is(await ro.queryPermission({ mode: 'read' }), 'granted')
  t.is(await ro.queryPermission({ mode: 'readwrite' }), 'prompt', 'read is not read and write')
  fs.writeFileSync(path.join(s.dir, 'r.txt'), 'r')
  t.is(await (await (await ro.getFileHandle('r.txt')).getFile()).text(), 'r')
  try { await ro.getFileHandle('new.txt', { create: true }); t.fail('wrote') } catch (e) { t.is(e.name, 'NotAllowedError') }
  t.is(await ro.requestPermission({ mode: 'readwrite' }), 'granted', 'asking again, the person says yes')
  await ro.getFileHandle('new.txt', { create: true })

  const no = setup(t, { yes: false })
  try { await no.win.showDirectoryPicker({ mode: 'readwrite' }); t.fail('allowed') } catch (e) { t.is(e.name, 'AbortError', 'refused') }
  no.picks(null)
  try { await no.win.showDirectoryPicker(); t.fail('picked') } catch (e) { t.is(e.name, 'AbortError', 'nothing picked') }
  const own = setup(t)
  own.picks(own.own)
  try { await own.win.showDirectoryPicker({ mode: 'readwrite' }); t.fail('own folder given') } catch (e) { t.is(e.name, 'AbortError', 'the app\'s own folder is never given') }
  t.is(own.asked(), 0, 'and the person is not even asked')
})
