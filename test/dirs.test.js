// The phone's showDirectoryPicker (shell/dirs-page.cjs + shell/dirs.js) does what Chromium's does (test/fixtures/dirs-suite.js,
// also run on Chromium itself by test/dirs.electron.js), and keeps a site in the folders it was given.
import test from 'brittle'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import { folders } from '../shell/folders.js'
import { createDirs } from '../shell/dirs.js'
import { toWire, fromWire } from '../engine/protocol.js'
import { suite } from './fixtures/dirs-suite.js'

const installDirs = createRequire(import.meta.url)('../shell/dirs-page.cjs')

async function setup (t, { yes = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-dirs-'))
  t.teardown(() => fs.rmSync(base, { recursive: true, force: true }))
  const own = path.join(base, 'own')
  const dir = path.join(base, 'game')
  fs.mkdirSync(own)
  fs.mkdirSync(dir)
  const grants = folders(path.join(base, 'folders.json'), [own])
  let picks = dir
  let asked = 0
  // the shell's address for a file: here a server that answers ranges, as the phone's does
  const shared = new Map()
  const server = http.createServer((req, res) => {
    const file = shared.get(req.url.slice(1))
    if (!file) { res.statusCode = 404; return res.end() }
    const size = fs.statSync(file).size
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const from = m ? Number(m[1]) : 0
    const to = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    res.writeHead(m ? 206 : 200, { 'content-length': to - from + 1 })
    fs.createReadStream(file, { start: from, end: to }).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.teardown(() => server.close())
  const share = (key, file) => { const id = String(shared.size); shared.set(id, file); return 'http://127.0.0.1:' + server.address().port + '/' + id }
  const call = createDirs(grants, { pick: async () => { if (!picks) throw new Error('cancelled'); return picks }, ask: async () => { asked++; return yes }, share })
  const win = Object.create(globalThis)
  // as the phone's bridge does: bytes cross as text, an error as { code, message }
  const invoke = async (msg) => {
    try { return { result: fromWire(JSON.parse(JSON.stringify(toWire(await call('site1', 'Game', fromWire(JSON.parse(JSON.stringify(toWire(msg)))))))) ?? null) } } catch (err) { return { error: { code: err.code, message: err.message } } }
  }
  const api = installDirs(win, invoke)
  return { base, own, dir, grants, win, api, invoke, picks: (p) => { picks = p }, asked: () => asked }
}

test('the same suite that Chromium passes', async (t) => {
  const s = await setup(t)
  const root = await s.win.showDirectoryPicker({ mode: 'readwrite' })
  await suite(root, (ok, what) => t.ok(ok, what))
})

test('what is written is on the disk, and a handle read back from storage works', async (t) => {
  const s = await setup(t)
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

test('a site keeps to the folders it was given', async (t) => {
  const s = await setup(t)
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

test('read only means read only, a refusal is AbortError, and the whole home is refused', async (t) => {
  const s = await setup(t)
  const ro = await s.win.showDirectoryPicker()
  t.is(await ro.queryPermission({ mode: 'read' }), 'granted')
  t.is(await ro.queryPermission({ mode: 'readwrite' }), 'prompt', 'read is not read and write')
  fs.writeFileSync(path.join(s.dir, 'r.txt'), 'r')
  t.is(await (await (await ro.getFileHandle('r.txt')).getFile()).text(), 'r')
  try { await ro.getFileHandle('new.txt', { create: true }); t.fail('wrote') } catch (e) { t.is(e.name, 'NotAllowedError') }
  t.is(await ro.requestPermission({ mode: 'readwrite' }), 'granted', 'asking again, the person says yes')
  await ro.getFileHandle('new.txt', { create: true })

  const no = await setup(t, { yes: false })
  try { await no.win.showDirectoryPicker({ mode: 'readwrite' }); t.fail('allowed') } catch (e) { t.is(e.name, 'AbortError', 'refused') }
  no.picks(null)
  try { await no.win.showDirectoryPicker(); t.fail('picked') } catch (e) { t.is(e.name, 'AbortError', 'nothing picked') }
  const own = await setup(t)
  own.picks(own.own)
  try { await own.win.showDirectoryPicker({ mode: 'readwrite' }); t.fail('own folder given') } catch (e) { t.is(e.name, 'AbortError', 'the app\'s own folder is never given') }
  t.is(own.asked(), 0, 'and the person is not even asked')
})
