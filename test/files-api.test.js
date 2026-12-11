// hyper.files: the engine handler (spec 038) against real SwarmFS instances in temp folders.
import test from 'brittle'
import fs from 'fs'
import path from 'path'
import { engine, siteFolder, tmpDir, eventually, codeOf, bootstrap, sleep } from './helpers.js'
import { startCollab } from '../sites/files/lib/collab.js'

const FILES = { title: 'Files', permissions: ['space', 'files'] }

/** An engine with a site allowed `files`: `f(method, ...args)` is hyper.files.<method>. */
async function filer (t, opts = {}) {
  const e = await engine(t, opts)
  const { key } = await e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: FILES }) })
  await e.rpc.request('site.open', { key })
  await e.rpc.request('site.consent', { key, allow: true })
  await e.rpc.request('site.permit', { key, permission: 'files', allow: true })
  const f = (method, ...args) => e.rpc.request('site.call', { key, method: 'files.' + method, args })
  return { ...e, site: key, f }
}
const write = (t, name, data) => { const p = path.join(tmpDir(t, 'src'), name); fs.writeFileSync(p, data); return p }

test('the files permission: declared, asked first, refused after a no; none for other sites', async (t) => {
  const e = await engine(t)
  const { key } = await e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: FILES }) })
  await e.rpc.request('site.open', { key })
  await e.rpc.request('site.consent', { key, allow: true })
  const spaces = () => e.rpc.request('site.call', { key, method: 'files.spaces', args: [] })
  t.is(await codeOf(spaces()), 'NEEDS_PERMISSION')
  await e.rpc.request('site.permit', { key, permission: 'files', allow: false })
  t.is(await codeOf(spaces()), 'NOT_ALLOWED')
  await e.rpc.request('site.permit', { key, permission: 'files', allow: true })
  t.alike(await spaces(), [])
  const { key: other } = await e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: { title: 'Other', permissions: ['space'] } }) })
  await e.rpc.request('site.open', { key: other })
  await e.rpc.request('site.consent', { key: other, allow: true })
  t.is(await codeOf(e.rpc.request('site.call', { key: other, method: 'files.spaces', args: [] })), 'NOT_ALLOWED')
  t.is(await codeOf(e.rpc.request('site.on', { key: other, event: 'files:change' })), 'NOT_ALLOWED', 'events too')
})

test('spaces: sites and circles hidden; entries, mkdir, drop in place, names', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  t.alike(await a.f('spaces'), [])
  const s = await a.f('create', 'Studio')
  t.alike([s.name, s.role, s.members, s.state], ['Studio', 'owner', 1, 'ok'])
  const ring = await a.rpc.request('circles.create', { name: 'C' })
  t.alike((await a.f('spaces')).map((x) => x.key), [s.key], 'the site and the circle are hidden')
  t.is(await codeOf(a.f('list', ring.key, ring.key)), 'NOT_FOUND', 'and not reachable')
  t.is(await codeOf(a.f('list', a.site, a.site)), 'NOT_FOUND')

  const dir = await a.f('mkdir', s.key, s.key, 'Docs')
  t.is(await codeOf(a.f('mkdir', s.key, s.key, 'Docs')), 'EXISTS')
  t.is(await codeOf(a.f('mkdir', s.key, s.key, 'a/b')), 'INVALID_NAME')
  const src = write(t, 'a.txt', 'hello')
  const [one] = await a.f('drop', s.key, dir.id, [src])
  const [two] = await a.f('drop', s.key, dir.id, [src])
  t.alike([one.name, two.name], ['a.txt', 'a 2.txt'], 'a taken name gets a number')
  t.is(fs.readFileSync(src, 'utf-8'), 'hello', 'the original is untouched')
  t.is((await a.f('get', s.key, one.id)).holders.find((h) => h.path)?.path, src, 'held where it lies: no copy')
  t.is((await a.f('get', s.key, two.id)).holders.find((h) => h.path)?.path, src, 'and the renamed one too')
  t.absent(fs.existsSync(path.join(a.dir, 'files')), 'nothing in the engine folder')
  t.ok(one.mtime > 0)

  const tree = path.join(tmpDir(t, 'tree'), 'Pics')
  fs.mkdirSync(path.join(tree, 'in'), { recursive: true })
  fs.writeFileSync(path.join(tree, 'in', 'x.txt'), 'x')
  const [folder] = await a.f('drop', s.key, s.key, [tree])
  t.is(folder.kind, 'folder')
  t.alike(await a.f('links'), [], 'a dropped folder is entries, not a linked folder')
  const inner = (await a.f('list', s.key, folder.id)).items[0]
  t.is((await a.f('list', s.key, inner.id)).items[0].name, 'x.txt')

  for (const bad of [[], ['rel/path'], [5], 'x']) t.is(await codeOf(a.f('drop', s.key, s.key, bad)), 'INVALID_PARAMS')
  t.is((await a.f('rename', s.key, one.id, 'b.txt')).name, 'b.txt')
  t.is((await a.f('move', s.key, one.id, s.key)).parent, s.key)
  t.is(await codeOf(a.f('move', s.key, dir.id, dir.id)), 'MOVE_INTO_SELF')
  t.is((await a.f('get', s.key, one.id)).name, 'b.txt')
  const recent = await a.f('recent', 5)
  t.ok(recent.length >= 2 && recent[0].spaceName === 'Studio' && recent[0].entry.id, 'recent files')
  t.alike(await a.f('swarm', s.key), { devices: 1, online: 1, available: 100 })
  t.is(await codeOf(a.f('reveal', s.key, folder.id)), 'NOT_AVAILABLE')
  t.is(fs.readFileSync((await a.f('reveal', s.key, one.id)).path, 'utf-8'), 'hello', 'reveal gives the engine its path')
  t.is(fs.readFileSync((await a.f('open', s.key, one.id)).path, 'utf-8'), 'hello', 'a file held here opens in place')
  t.is(await codeOf(a.f('open', s.key, folder.id)), 'INVALID_PARAMS')
  const seen = await a.f('view', s.key, one.id)
  t.alike(seen, { path: src, name: (await a.f('get', s.key, one.id)).name, size: 5 }, 'view: where the bytes can be read, not opened by the system')
  t.is(await codeOf(a.f('view', s.key, folder.id)), 'INVALID_PARAMS')
  t.ok((await a.f('storage')).total > 0)
})

test('two devices: invite, join, roles, fetch with progress, bin and restore', async (t) => {
  t.timeout(180000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Team')
  const got = []
  const sub = await b.rpc.request('site.on', { key: b.site, event: 'files:progress' })
  b.listeners.add((event, data) => { if (event === 'event' && data.id === sub.id) got.push(data.data) })
  t.is(await codeOf(a.f('invite', s.key, { role: 'admin' })), 'INVALID_PARAMS')
  const code = await a.f('invite', s.key, { role: 'editor', uses: 1 })
  t.is((await b.f('join', code)).key, s.key)
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)
  const them = (await a.f('members', s.key)).find((m) => !m.you)
  t.is(them.role, 'editor')
  await a.f('setRole', s.key, them.identity, 'trusted')
  t.is((await a.f('members', s.key)).find((m) => !m.you).role, 'trusted')
  t.is(await codeOf(a.f('setRole', s.key, them.identity, 'owner')), 'INVALID_PARAMS')

  const size = 3 * 1024 * 1024
  const [added] = await a.f('drop', s.key, s.key, [write(t, 'big.bin', Buffer.alloc(size, 7))])
  const there = await eventually(async () => (await b.f('list', s.key, s.key)).items.find((e) => e.name === 'big.bin'), 60000, 200)
  t.ok(there, 'listed on the other device')
  t.absent(there.holders.some((h) => h.path), 'not held there yet')
  const opened = await b.f('open', s.key, added.id)
  t.ok(opened.path.startsWith(b.dir) && path.basename(opened.path) === 'big.bin', 'opened under its own name: ' + opened.path)
  const cached = fs.readdirSync(path.join(b.dir, 'app-storage')).find((n) => /^[0-9a-f]{64}\.bin$/.test(n))
  t.ok(cached, 'the cache keeps its hash name')
  t.is(fs.statSync(opened.path).ino, fs.statSync(path.join(b.dir, 'app-storage', cached)).ino, 'a link to it: no second copy of the bytes')
  t.is((await b.f('open', s.key, added.id)).path, opened.path, 'opened again: the same link')
  fs.rmSync(path.join(b.dir, 'app-storage', cached)) // evicted from the cache: the link alone keeps the bytes
  t.is(fs.statSync(opened.path).nlink, 1)
  const again = await b.f('open', s.key, added.id) // fetched again; the stale link is removed first, then made anew to the new cache file
  t.is(again.path, opened.path)
  t.is(fs.statSync(again.path).nlink, 2, 'a link to the new cache file')
  t.is(fs.statSync(opened.path).size, size)
  await eventually(() => got.some((p) => p.id === added.id && p.size === size), 10000, 100)
  t.ok(got.some((p) => p.id === added.id && p.size === size), 'progress events')
  t.ok((await a.f('get', s.key, added.id)).holders.length >= 1, 'holders')

  t.is(await b.f('cancel', ''), true, "cancel('') is the shell's no-op that asks for the permission")
  // cancel: a big file, stopped as soon as the fetch has started (the call retries until it has)
  const [huge] = await a.f('drop', s.key, s.key, [write(t, 'huge.bin', Buffer.alloc(150 * 1024 * 1024, 3))])
  await eventually(async () => (await b.f('list', s.key, s.key)).items.find((e) => e.name === 'huge.bin'), 60000, 200)
  const opening = b.f('open', s.key, huge.id)
  let settled = false
  opening.then(() => { settled = true }, () => { settled = true })
  while (!settled) { await b.f('cancel', huge.id); await sleep(10) }
  t.is(await codeOf(opening), 'CANCELLED', 'cancel stops the fetch')
  t.absent(fs.existsSync(path.join(b.dir, 'app-storage', huge.hash + '.bin')), 'and leaves nothing')

  // download: a copy where the person chose (the shell's dialog gives the folder), not in the cache; one cancel stops it
  const dest = tmpDir(t, 'dl')
  t.alike(await b.f('download', s.key, [added.id], dest), { path: dest, count: 1 })
  t.is(fs.statSync(path.join(dest, 'big.bin')).size, size, 'the copy is in the chosen folder')
  const cancelled = tmpDir(t, 'dl-cancel')
  const downloading = b.f('download', s.key, [huge.id], cancelled)
  let over = false
  downloading.then(() => { over = true }, () => { over = true })
  while (!over) { await b.f('cancel', huge.id); await sleep(10) }
  t.is(await codeOf(downloading), 'CANCELLED', 'cancel stops a download')
  t.alike(fs.readdirSync(cancelled), [], 'and leaves nothing in the folder')

  await b.f('remove', s.key, added.id)
  const bin = await eventually(async () => { const x = await a.f('bin', s.key); return x.length ? x : null }, 60000, 200)
  t.is(bin[0].name, 'big.bin')
  t.is((await a.f('restore', s.key, bin[0].id)).name, 'big.bin')
  t.is(await codeOf(a.f('restore', s.key, 'nope')), 'NOT_FOUND')
  await a.f('revokeInvite', s.key, code)
  await b.f('leave', s.key)
  t.alike(await b.f('spaces'), [])
})

test('cancel, settings and devices, seed.* of listed spaces only', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  t.is(await a.f('cancel', 'nothing'), true)
  t.is(typeof (await a.f('settings')).minFree, 'number')
  t.is((await a.f('setSettings', { minFree: 0, deviceName: 'Desk' })).deviceName, 'Desk')
  t.is(await codeOf(a.f('setSettings', { deviceName: '' })), 'INVALID_NAME')
  t.is(await codeOf(a.f('setSettings', { minFree: -1 })), 'INVALID_PARAMS')
  t.alike((await a.f('devices')).map((d) => [d.name, d.current]), [['Desk', true]])
  const s = await a.f('create', 'Mine')
  t.alike((await a.f('seed.status')).spaces.map((x) => x.key), [s.key], 'the site is not listed')
  await a.f('seed.setMode', s.key, 'mirror')
  t.is((await a.f('seed.status')).spaces[0].mode, 'mirror')
  t.is(await codeOf(a.f('seed.setMode', a.site, 'mirror')), 'NOT_FOUND', 'a site is not a files space')
  t.is(await codeOf(a.f('seed.pin', 'x', 'y')), 'NOT_FOUND')
  await a.f('seed.setCap', null, 5e9)
  t.is((await a.f('seed.status')).cap, 5e9)
  t.is(await codeOf(a.f('seed.nope')), 'UNKNOWN_METHOD')
})

test('link: the path is the shell\'s; ignore rules only of a linked folder', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const s = await a.f('create', 'Linked')
  t.is(await codeOf(a.f('link', s.key, s.key)), 'INVALID_PARAMS', 'no folder, no link')
  const folder = tmpDir(t, 'linked')
  const l = await a.f('link', s.key, s.key, folder)
  t.alike([l.path, l.space], [path.resolve(folder), s.key])
  t.alike((await a.f('links')).map((x) => x.path), [path.resolve(folder)])
  t.is(await a.f('ignore', l.path), '')
  await a.f('setIgnore', l.path, '*.tmp\n')
  t.is(fs.readFileSync(path.join(folder, '.swarmfsignore'), 'utf-8'), '*.tmp\n')
  t.is(await codeOf(a.f('ignore', path.join(folder, '..'))), 'NOT_FOUND', 'a path that is not a link')
  const inside = path.join(folder, 'inside.txt')
  fs.writeFileSync(inside, 'inside')
  const [copied] = await a.f('drop', s.key, s.key, [inside])
  t.ok((await a.f('get', s.key, copied.id)).holders.some((h) => h.path && h.path.startsWith(a.dir)), 'a file of a linked folder is copied out: it is an entry already')
  await a.f('unlink', l.path)
  t.alike(await a.f('links'), [])
})

test('link: one folder of a space, not all of it', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const s = await a.f('create', 'Partial')
  const photos = await a.f('mkdir', s.key, s.key, 'Photos')
  const [kept] = await a.f('drop', s.key, s.key, [write(t, 'readme.txt', 'at the top')])
  const folder = tmpDir(t, 'photos')
  fs.writeFileSync(path.join(folder, 'cat.txt'), 'a cat')
  const l = await a.f('link', s.key, photos.id, folder)
  t.alike([l.path, l.space, l.folder], [path.resolve(folder), s.key, photos.id])
  await eventually(async () => (await a.f('list', s.key, photos.id)).items.some((e) => e.name === 'cat.txt'), 20000)
  t.ok(!(await a.f('list', s.key, s.key)).items.some((e) => e.name === 'cat.txt'), 'the folder\'s files are in that folder, not at the top')
  t.ok(!fs.existsSync(path.join(folder, 'readme.txt')), "the rest of the space is not placed in the local folder")
  t.is(await codeOf(a.f('link', s.key, photos.id, tmpDir(t, 'again'))), 'EXISTS', 'a folder is synced to one place')
  t.ok(kept.id)
  await a.f('unlink', l.path)
})

test('two devices as the app uses them: holders shown, rename, role change, pin, bin and restore, the holdings setting', async (t) => {
  t.timeout(240000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Studio')
  const [mine] = await a.f('drop', s.key, s.key, [write(t, 'plan.txt', 'the plan')])
  t.is((await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))).key, s.key)
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)

  // Other people's holdings are private in SwarmFS until shown: the app shows them, or every file of someone else reads Unavailable.
  const seen = await eventually(async () => (await b.f('list', s.key, s.key)).items.find((e) => e.name === 'plan.txt'), 60000, 200)
  const theirs = await eventually(async () => (await b.f('get', s.key, mine.id)).holders.find((h) => h.online && !h.path), 30000, 300)
  t.ok(theirs, "b sees a's device holding plan.txt, so it is not Unavailable: " + JSON.stringify(seen.holders))
  t.is((await a.f('settings')).showHoldings, true)
  t.is(await codeOf(a.f('setSettings', { showHoldings: 'yes' })), 'INVALID_PARAMS')
  t.is((await a.f('setSettings', { showHoldings: false })).showHoldings, false, 'turned off and back on')
  t.is((await a.f('setSettings', { showHoldings: true })).showHoldings, true)

  t.is((await b.f('rename', s.key, mine.id, 'plan v2.txt')).name, 'plan v2.txt')
  await eventually(async () => (await a.f('get', s.key, mine.id)).name === 'plan v2.txt', 60000, 200)
  const them = (await a.f('members', s.key)).find((m) => !m.you)
  await a.f('setRole', s.key, them.identity, 'admin')
  t.ok(await eventually(async () => (await b.f('spaces'))[0].role === 'admin', 60000, 200), 'the new role reaches b')

  t.is(await b.f('seed.pin', s.key, mine.id), true)
  const held = await eventually(async () => (await b.f('get', s.key, mine.id)).holders.find((h) => h.path), 60000, 200)
  t.ok(held && fs.readFileSync(held.path, 'utf-8') === 'the plan', 'a pinned file is fetched and kept on this device')
  t.ok((await b.f('seed.status', { files: true })).spaces[0].files.some((f) => f.id === mine.id && f.pinned))

  await b.f('remove', s.key, mine.id)
  const bin = await eventually(async () => { const x = await a.f('bin', s.key); return x.length ? x : null }, 60000, 200)
  t.is(bin[0].name, 'plan v2.txt')
  t.is((await a.f('restore', s.key, bin[0].id)).name, 'plan v2.txt', 'restored by the other device')
})

test('download: files and folders to a chosen folder, names, the page cannot name a path', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const s = await a.f('create', 'Mine')
  const tree = path.join(tmpDir(t, 'tree'), 'Pics')
  fs.mkdirSync(path.join(tree, 'in'), { recursive: true })
  fs.writeFileSync(path.join(tree, 'in', 'x.txt'), 'x')
  fs.writeFileSync(path.join(tree, 'top.txt'), 'top')
  const [folder, file] = await a.f('drop', s.key, s.key, [tree, write(t, 'a.txt', 'hello')])
  const dest = tmpDir(t, 'dest')
  const r = await a.f('download', s.key, [folder.id, file.id], dest)
  t.alike(r, { path: dest, count: 3 })
  t.is(fs.readFileSync(path.join(dest, 'Pics', 'in', 'x.txt'), 'utf-8'), 'x', 'a folder keeps its structure')
  t.is(fs.readFileSync(path.join(dest, 'Pics', 'top.txt'), 'utf-8'), 'top')
  t.is(fs.readFileSync(path.join(dest, 'a.txt'), 'utf-8'), 'hello')
  await a.f('download', s.key, [folder.id, file.id], dest)
  t.is(fs.readFileSync(path.join(dest, 'a 2.txt'), 'utf-8'), 'hello', 'a taken name gets a number')
  t.ok(fs.existsSync(path.join(dest, 'Pics 2', 'in', 'x.txt')), 'and so does a folder')
  t.is(await codeOf(a.f('download', s.key, [file.id], 'relative')), 'INVALID_PARAMS', 'a folder to copy to is needed')
  t.is(await codeOf(a.f('download', s.key, [file.id], path.join(dest, 'a.txt'))), 'INVALID_PARAMS', 'a file is not a folder')
  t.is(await codeOf(a.f('download', s.key, [], dest)), 'INVALID_PARAMS')
  t.is(await codeOf(a.f('download', s.key, ['nope'], dest)), 'NOT_FOUND')
})

test('download from another device: many files at once keep their names, bytes and structure; a failure names its cause', async (t) => {
  t.timeout(180000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Many')
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)

  const tree = path.join(tmpDir(t, 'tree'), 'Pack')
  fs.mkdirSync(path.join(tree, 'in'), { recursive: true })
  const bytes = (i) => Buffer.concat([Buffer.from(`file ${i}
`), Buffer.alloc(1000 + i * 131, i)])
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(tree, i % 3 ? 'in' : '', `f${i}.bin`), bytes(i))
  const [pack, same] = await a.f('drop', s.key, s.key, [tree, write(t, 'f0.bin', 'a file of the same name at the top')])
  await eventually(async () => (await b.f('list', s.key, s.key)).items.length === 2 && (await b.f('list', s.key, pack.id)).items.length === 5, 60000, 200)

  const dest = tmpDir(t, 'dest')
  const r = await b.f('download', s.key, [pack.id, same.id], dest)
  t.is(r.count, 13)
  for (let i = 0; i < 12; i++) t.ok(fs.readFileSync(path.join(dest, 'Pack', i % 3 ? 'in' : '', `f${i}.bin`)).equals(bytes(i)), `f${i}.bin`)
  t.is(fs.readFileSync(path.join(dest, 'f0.bin'), 'utf-8'), 'a file of the same name at the top')
  t.alike(fs.readdirSync(dest).filter((n) => /\.part/.test(n)), [], 'no resume marker is left')

  // a taken name is found while the files of the job are still being fetched, not only on disk
  const twice = tmpDir(t, 'twice')
  const r2 = await b.f('download', s.key, [same.id, same.id], twice)
  t.alike([r2.count, fs.readdirSync(twice).sort()], [2, ['f0 2.bin', 'f0.bin']])
})

test('view of a file another device holds: ranges are read from the peers, any order, and the file is not downloaded', async (t) => {
  t.timeout(180000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Streams')
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)
  const size = 24 * 1024 * 1024 + 123
  const content = Buffer.alloc(size)
  for (let i = 0; i < size; i += 4096) content.writeUInt32LE((i * 2654435761) >>> 0, i) // not all one byte: a wrong range would show
  const [added] = await a.f('drop', s.key, s.key, [write(t, 'film.bin', content)])
  await eventually(async () => (await b.f('list', s.key, s.key)).items.find((e) => e.id === added.id), 60000, 200)

  const v = await b.f('view', s.key, added.id)
  t.ok(v.stream && !v.path, 'not held here: a stream, no path')
  t.alike([v.name, v.size], ['film.bin', size])
  t.alike(Buffer.from(await b.f('readStream', v.stream, size - 1000, 1000)), content.subarray(size - 1000), 'the end first')
  t.alike(Buffer.from(await b.f('readStream', v.stream, 0, 5000)), content.subarray(0, 5000), 'the start')
  t.alike(Buffer.from(await b.f('readStream', v.stream, 1500000, 70000)), content.subarray(1500000, 1570000), 'the middle')
  t.is((await b.f('view', s.key, added.id)).stream, v.stream, 'asked again while it goes on: the same stream')
  t.is(await codeOf(b.f('readStream', 'nope', 0, 1)), 'NOT_FOUND')
  t.is(await codeOf(b.f('readStream', v.stream, -1, 1)), 'INVALID_PARAMS')

  await new Promise((resolve) => setTimeout(resolve, 2000)) // time for a download that should not be happening
  t.absent((await b.f('get', s.key, added.id)).holders.find((h) => h.device !== a.device && h.path), 'looking at a file did not download it')
  t.alike(Buffer.from(await b.f('readStream', v.stream, 12000000, 100)), content.subarray(12000000, 12000100), 'a range far from the others')
  // a player: many reads of 256 KiB at once, overlapping, as the WebView asks for them
  const reads = []
  for (let at = 0; at < 8 * 1024 * 1024; at += 262144) reads.push(b.f('readStream', v.stream, at, 262144).then((got) => [at, Buffer.from(got)]))
  for (const [at, got] of await Promise.all(reads)) if (!got.equals(content.subarray(at, at + got.length)) || got.length !== 262144) { t.fail('wrong bytes at ' + at + ' (' + got.length + ')'); break }
})

test('every job tells what it is: imports, downloads, copies and moves; cancelAll stops them all', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const one = await a.f('create', 'First')
  const two = await a.f('create', 'Second')
  const got = []
  const sub = await a.rpc.request('site.on', { key: a.site, event: 'files:progress' })
  a.listeners.add((event, data) => { if (event === 'event' && data.id === sub.id) got.push(data.data) })
  const kinds = () => [...new Set(got.filter((p) => p.phase).map((p) => p.kind + ':' + p.to))].sort()

  const [file] = await a.f('drop', one.key, one.key, [write(t, 'a.txt', 'hello')])
  await a.f('copy', one.key, [file.id], two.key, two.key)
  const [moved] = await a.f('moveTo', one.key, [file.id], two.key, two.key)
  const dest = tmpDir(t, 'dest')
  await a.f('download', two.key, [moved.id], dest)
  t.alike(kinds(), ['copy:Second', 'download:', 'import:First', 'move:Second'], 'kind and, for what goes into a space, its name')
  const downloaded = got.filter((p) => p.kind === 'download')
  t.alike([downloaded.at(-1).phase, downloaded.at(-1).all.files, downloaded.at(-1).all.count], ['done', 1, 1], 'a download counts its files')
  t.is(await a.f('cancelAll'), 0, 'nothing running: nothing stopped')

  // two imports running; cancelAll stops both at once, and what was added stays
  got.length = 0
  const first = a.f('drop', one.key, one.key, [write(t, 'x1.bin', Buffer.alloc(8 * 1024 * 1024, 1)), write(t, 'x2.bin', Buffer.alloc(8 * 1024 * 1024, 2)), write(t, 'x3.bin', Buffer.alloc(8 * 1024 * 1024, 3))])
  const second = a.f('drop', two.key, two.key, [write(t, 'y1.bin', Buffer.alloc(8 * 1024 * 1024, 4)), write(t, 'y2.bin', Buffer.alloc(8 * 1024 * 1024, 5)), write(t, 'y3.bin', Buffer.alloc(8 * 1024 * 1024, 6))])
  const stopped = [first, second].map((p) => p.then(() => 'finished', (e) => e.code))
  for (let end = Date.now() + 20000; new Set(got.filter((p) => p.phase === 'hash').map((p) => p.id)).size < 2 && Date.now() < end;) await sleep(2)
  const n = await a.f('cancelAll')
  t.ok(n >= 2, `cancelAll said ${n}`)
  t.alike(await Promise.all(stopped), ['CANCELLED', 'CANCELLED'], 'both imports stop')
  t.is(await a.f('cancelAll'), 0, 'and nothing is left running')
})

test('copy and move between spaces: the same bytes on the same file, names numbered, folders deep, the move after the copy', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const one = await a.f('create', 'One')
  const two = await a.f('create', 'Two')
  const src = write(t, 'a.txt', 'hello')
  const tree = path.join(tmpDir(t, 'tree'), 'Pics')
  fs.mkdirSync(path.join(tree, 'in'), { recursive: true })
  fs.writeFileSync(path.join(tree, 'in', 'x.txt'), 'x')
  const [file, folder] = await a.f('drop', one.key, one.key, [src, tree])

  const [c1] = await a.f('copy', one.key, [file.id], two.key, two.key)
  t.is(c1.name, 'a.txt')
  t.is((await a.f('get', two.key, c1.id)).holders.find((h) => h.path)?.path, src, 'held on the same file: no second copy of the bytes')
  t.absent(fs.existsSync(path.join(a.dir, 'files', two.key)), 'nothing written for it')
  t.is((await a.f('copy', one.key, [file.id], two.key, two.key))[0].name, 'a 2.txt', 'a taken name gets a number')

  const [pics] = await a.f('copy', one.key, [folder.id], two.key, two.key)
  const inner = (await a.f('list', two.key, pics.id)).items[0]
  t.is((await a.f('list', two.key, inner.id)).items[0].name, 'x.txt', 'a folder with all under it')

  const moved = await a.f('moveTo', one.key, [file.id], two.key, two.key)
  t.is(moved[0].name, 'a 3.txt')
  t.is(await codeOf(a.f('get', one.key, file.id)), 'NOT_FOUND', 'the original is gone once copied')
  t.is(await codeOf(a.f('copy', one.key, [], two.key, two.key)), 'INVALID_PARAMS')
  t.is(await codeOf(a.f('copy', one.key, ['nope'], two.key, two.key)), 'NOT_FOUND')
})

test('an import tells its hashing and announce, rate-bounded, and can be cancelled in the middle of a file; the bandwidth meter', async (t) => {
  t.timeout(120000)
  const a = await filer(t)
  const s = await a.f('create', 'Imports')
  const got = []
  const sub = await a.rpc.request('site.on', { key: a.site, event: 'files:progress' })
  const meter = await a.rpc.request('site.on', { key: a.site, event: 'files:bandwidth' })
  const beats = []
  a.listeners.add((event, data) => {
    if (event !== 'event') return
    if (data.id === sub.id) got.push({ ...data.data, at: Date.now() })
    if (data.id === meter.id) beats.push(data.data)
  })

  const size = 20 * 1024 * 1024
  const start = Date.now()
  const [one] = await a.f('drop', s.key, s.key, [write(t, 'one.bin', Buffer.alloc(size, 1))])
  const spent = Date.now() - start
  const mine = got.filter((p) => p.phase)
  t.alike([...new Set(mine.map((p) => p.phase))], ['hash', 'announce', 'done'], 'the phases, in order: nothing is copied')
  t.ok(mine.every((p) => p.space === s.key && p.id === mine[0].id), 'one job')
  t.alike([mine.at(-1).all.size, mine.at(-1).all.done, mine.at(-1).all.files], [size, size, 1], 'the overall bar reaches its end')
  t.ok(mine.length <= 6 + Math.ceil(spent / 250) + 1, `at most 4 a second a job: ${mine.length} in ${spent} ms`)
  t.is((await a.f('list', s.key, s.key)).items[0].id, one.id)

  // cancel at the first hash event: the file being hashed stops (not added unless it had finished), the next is not added
  const seen = got.length
  const dropping = a.f('drop', s.key, s.key, [write(t, 'two.bin', Buffer.alloc(8 * 1024 * 1024, 2)), write(t, 'three.bin', 'x')])
  let settled = false
  dropping.then(() => { settled = true }, () => { settled = true })
  while (!settled) { const job = got.slice(seen).find((p) => p.phase === 'hash'); if (job) await a.f('cancel', job.id); await sleep(1) }
  t.is(await codeOf(dropping), 'CANCELLED')
  const names = (await a.f('list', s.key, s.key)).items.map((e) => e.name)
  t.ok(names.includes('one.bin') && !names.includes('three.bin'), 'the next file is not added') // two.bin: added only when its hashing was done before the cancel got there (a slow machine's fast disk)
  t.is(got.at(-1).phase, 'done', 'and the job is over')

  const bw = await a.f('bandwidth')
  t.alike([typeof bw.up, typeof bw.downRate, bw.limit], ['number', 'number', null], 'bandwidth')
  await eventually(() => beats.length >= 1, 5000, 50)
  const n = beats.length
  await sleep(2100)
  t.ok(beats.length - n <= 5, `at most 2 a second: ${beats.length - n} in 2.1 s`)
  t.ok(beats.length - n >= 2, 'and it goes on')
  t.alike(Object.keys(beats.at(-1)).sort(), ['down', 'downRate', 'limit', 'up', 'upRate'])
})

test('folder rules over two devices: the admin sets one, the member is refused naming the folder, restores their own file; the admin reverts', async (t) => {
  t.timeout(240000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Rules')
  const heard = []
  const sub = await a.rpc.request('site.on', { key: a.site, event: 'files:progress' })
  a.listeners.add((event, data) => { if (event === 'event' && data.id === sub.id) heard.push(data.data.phase) })
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)
  const policies = await a.f('mkdir', s.key, s.key, 'Policies')
  const open = await a.f('mkdir', s.key, s.key, 'Open')
  await eventually(async () => (await b.f('list', s.key, s.key)).items.length === 2, 60000, 200)
  t.alike(await a.f('folderRule', s.key, policies.id), { rule: null, effective: null })
  t.is(await codeOf(a.f('setFolderRule', s.key, policies.id, { minRole: 5 })), 'INVALID_PARAMS')
  t.is(await codeOf(a.f('setFolderRule', s.key, policies.id, { members: [{ identity: 'x', write: true }] })), 'INVALID_PARAMS')

  await a.f('setFolderRule', s.key, policies.id, { minRole: 'admin' })
  await eventually(async () => (await b.f('canWrite', s.key, policies.id)) === false, 60000, 200)
  t.is(await b.f('canWrite', s.key, open.id), true, 'elsewhere the member still writes')
  const refused = await b.f('mkdir', s.key, policies.id, 'Nope').catch((e) => e)
  t.alike([refused.code, refused.folder], ['NOT_ALLOWED', policies.id], 'refused, and the folder the rule is set on reaches the page')
  const dropped = await b.f('drop', s.key, policies.id, [write(t, 'x.txt', 'x')]).catch((e) => e)
  t.alike([dropped.code, dropped.folder], ['NOT_ALLOWED', policies.id], 'an upload too')
  t.is(await codeOf(b.f('setFolderRule', s.key, policies.id, {})), 'NOT_ALLOWED', 'only owner and admins set rules')
  const them = (await a.f('members', s.key, policies.id)).find((m) => !m.you)
  t.alike(them.write, { allowed: false, from: 'minRole', folder: policies.id }, 'members(folder) says who writes and why')
  t.is((await a.f('members', s.key)).find((m) => !m.you).write, undefined, 'without a folder, as before')
  t.ok((await a.f('mkdir', s.key, policies.id, 'Rules.md')).id, 'the admin writes')
  await a.f('setFolderRule', s.key, policies.id, { minRole: 'admin', members: [{ identity: them.identity, write: true }] })
  await eventually(async () => (await b.f('canWrite', s.key, policies.id)) === true, 60000, 200)
  t.ok((await b.f('mkdir', s.key, policies.id, 'Mine')).id, 'an override lets one person write')

  // the member's own file: renamed, restored to its first version, then the admin reverts the folder to before the rename
  const [mine] = await b.f('drop', s.key, open.id, [write(t, 'mine.txt', 'mine')])
  await eventually(async () => (await a.f('list', s.key, open.id)).items.some((e) => e.id === mine.id), 60000, 200)
  await sleep(50)
  const before = Date.now()
  await sleep(50)
  await b.f('rename', s.key, mine.id, 'renamed.txt')
  const versions = (await b.f('history', s.key, mine.id)).items
  t.alike([versions.length, versions[0].changes, versions[0].by.identity === them.identity], [2, ['renamed'], true], 'history: newest first, what, who')
  const first = versions.find((v) => v.version === 1)
  const back = await b.f('restore', s.key, mine.id, first.version)
  t.is(back.id, mine.id, 'a member restores a version of their own file')
  t.is(back.name, 'renamed.txt', 'name and place stay (a version with other content needs an edit, which only a synced folder makes: SwarmFS tests that)')
  t.is(await codeOf(b.f('restore', s.key, mine.id, 0)), 'INVALID_PARAMS')
  t.is(await codeOf(b.f('revertFolder', s.key, open.id, before)), 'NOT_ALLOWED', 'a member cannot revert')
  t.is((await a.f('history', s.key, s.key, { author: them.identity })).items.every((c) => c.by.identity === them.identity), true, 'the filter by person, the whole space')

  await eventually(async () => (await a.f('get', s.key, mine.id)).name === 'renamed.txt', 60000, 200)
  const report = await a.f('revertFolder', s.key, open.id, before)
  t.ok(report.restored.some((r) => r.id === mine.id && r.what.includes('name')), 'the revert puts the name back')
  t.is((await a.f('get', s.key, mine.id)).name, 'mine.txt')
  t.alike((await a.f('revertFolder', s.key, open.id, before)).restored, [], 'run again, nothing changes')
  t.ok(heard.includes('revert') && heard.includes('done'), 'a job: progress events')
  t.is(await a.f('keepVersions', s.key), 30)
  await a.f('setKeepVersions', s.key, 14)
  t.is(await a.f('keepVersions', s.key), 14)
  t.is(await codeOf(b.f('setKeepVersions', s.key, 3)), 'NOT_ALLOWED')
})

test('editing: read and write a text file as new versions, a stale base is a conflict, too large and folders refused, a folder rule refuses the save', async (t) => {
  t.timeout(240000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Edits')
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)
  const [note] = await a.f('drop', s.key, s.key, [write(t, 'note.txt', 'one')])
  const [big] = await a.f('drop', s.key, s.key, [write(t, 'big.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 97))])
  const folder = await a.f('mkdir', s.key, s.key, 'F')
  await eventually(async () => (await b.f('list', s.key, s.key)).items.length === 3, 60000, 200)

  const first = await a.f('read', s.key, note.id)
  t.alike([Buffer.from(first.bytes).toString(), first.name, first.size], ['one', 'note.txt', 3])
  t.is(await codeOf(a.f('read', s.key, big.id)), 'TOO_LARGE')
  t.is(await codeOf(a.f('read', s.key, folder.id)), 'INVALID_PARAMS')
  t.is(await codeOf(a.f('write', s.key, folder.id, Buffer.from('x'))), 'INVALID_PARAMS')

  const saved = await a.f('write', s.key, note.id, Buffer.from('two'), first.hash)
  t.not(saved.hash, first.hash, 'a new version has its own hash')
  t.ok(await eventually(async () => { const e = await b.f('get', s.key, note.id); return e.hash === saved.hash && e.holders.some((h) => h.device !== b.device && h.online) }, 60000, 200), 'the other device sees the writer hold the new version, not unavailable')
  t.is(Buffer.from((await a.f('read', s.key, note.id)).bytes).toString(), 'two')
  t.is((await a.f('history', s.key, note.id)).items.length, 2, 'the history keeps the first')
  const again = await a.f('write', s.key, note.id, Buffer.from('three'), saved.hash)
  t.is(Buffer.from((await a.f('read', s.key, note.id)).bytes).toString(), 'three', 'saved again from the version the last save gave')

  // the other device read the old text, and the first has saved since
  const theirs = await eventually(async () => { const v = await b.f('read', s.key, note.id); return Buffer.from(v.bytes).toString() === 'three' ? v : null }, 60000, 200)
  await a.f('write', s.key, note.id, Buffer.from('four'), again.hash)
  t.is(await codeOf(b.f('write', s.key, note.id, Buffer.from('mine'), theirs.hash)), 'CONFLICT', 'a stale base is refused')
  await eventually(async () => Buffer.from((await b.f('read', s.key, note.id)).bytes).toString() === 'four', 60000, 200)
  t.is(Buffer.from((await a.f('read', s.key, note.id)).bytes).toString(), 'four', 'nothing was changed by the refused save')
  await b.f('write', s.key, note.id, Buffer.from('mine'), null)
  t.is(Buffer.from((await b.f('read', s.key, note.id)).bytes).toString(), 'mine', 'without a base it overwrites')

  await a.f('setFolderRule', s.key, s.key, { minRole: 'admin' })
  await eventually(async () => (await b.f('canWrite', s.key, s.key)) === false, 60000, 200)
  t.is(await codeOf(b.f('write', s.key, note.id, Buffer.from('no'))), 'NOT_ALLOWED', 'a folder rule refuses the save')
})

test('co-editing room: editors hear each other, a reader is not heard, leaving is heard', async (t) => {
  t.timeout(180000)
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const c = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Together')
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await c.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 3, 60000, 200)
  const [note] = await a.f('drop', s.key, s.key, [write(t, 'note.txt', 'one')])
  await eventually(async () => (await b.f('list', s.key, s.key)).items.length === 1 && (await c.f('list', s.key, s.key)).items.length === 1, 60000, 200)

  /** @param {any} who */
  const listen = async (who) => {
    const got = []
    const sub = await who.rpc.request('site.on', { key: who.site, event: 'files:collab' })
    who.listeners.add((event, data) => { if (event === 'event' && data.id === sub.id) got.push(data.data) })
    return got
  }
  const heardA = await listen(a)
  const heardB = await listen(b)
  const mineA = await a.f('collabJoin', s.key, note.id)
  await b.f('collabJoin', s.key, note.id)
  t.ok(mineA.device, 'joining says which device this is')
  t.ok(await eventually(() => heardA.some((e) => e.type === 'join') && heardB.some((e) => e.type === 'join'), 60000, 100), 'each hears the other join')
  t.is(await a.f('collabSend', s.key, note.id, Buffer.from('hello')), 1, 'sent to one editor')
  t.ok(await eventually(() => heardB.some((e) => e.type === 'message' && Buffer.from(e.data).toString() === 'hello' && e.entry === note.id), 30000, 100), 'and heard')
  t.is(await codeOf(a.f('collabSend', s.key, 'other-entry', Buffer.from('x'))), 'NOT_FOUND', 'not in that room')
  await a.f('collabLeave', s.key, note.id)
  t.ok(await eventually(() => heardB.some((e) => e.type === 'leave'), 30000, 100), 'a leaving is heard')

  // who may not write the file is not heard: a message of theirs would be saved by whoever saves
  await b.f('collabLeave', s.key, note.id)
  await a.f('setFolderRule', s.key, s.key, { minRole: 'admin' })
  await eventually(async () => (await b.f('canWrite', s.key, s.key)) === false, 60000, 200)
  await sleep(5500) // the engine looks at who may write every few seconds
  heardA.length = 0
  await a.f('collabJoin', s.key, note.id)
  await b.f('collabJoin', s.key, note.id)
  await sleep(2000)
  await b.f('collabSend', s.key, note.id, Buffer.from('let me in'))
  await sleep(2000)
  t.is(heardA.filter((e) => e.device !== mineA.device).length, 0, 'nothing of an editor the folder rule shut out is heard')
})

test('co-editing through two engines: the document, a big one, edits made together and who writes the file', async (t) => {
  t.timeout(180000)
  if (typeof Bare !== 'undefined') return t.pass('skipped on Bare: Yjs needs node:crypto') // test/files-collab.test.js runs the logic on Node
  const Y = await import('yjs')
  const { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } = await import('y-protocols/awareness')
  const net = await bootstrap(t)
  const a = await filer(t, { bootstrap: net })
  const b = await filer(t, { bootstrap: net })
  const s = await a.f('create', 'Docs')
  await b.f('join', await a.f('invite', s.key, { role: 'editor', uses: 1 }))
  await eventually(async () => (await a.f('members', s.key)).length === 2, 60000, 200)
  const big = ('a line of the file' + String.fromCharCode(10)).repeat(15000) // 285 KB: over twenty messages
  const [note] = await a.f('drop', s.key, s.key, [write(t, 'note.txt', big)])
  await eventually(async () => (await b.f('list', s.key, s.key)).items.length === 1, 60000, 200)

  /** the page's api, over an engine: what startCollab needs of it */
  const pageOf = (who) => {
    const subs = new Set()
    const ready = who.rpc.request('site.on', { key: who.site, event: 'files:collab' }).then((sub) => {
      who.listeners.add((event, data) => { if (event === 'event' && data.id === sub.id) for (const fn of subs) fn({ ...data.data, data: data.data.data ? Uint8Array.from(data.data.data) : undefined }) })
    })
    return {
      on: (event, fn) => { subs.add(fn); return () => subs.delete(fn) },
      collabJoin: async (space, entry) => { await ready; return who.f('collabJoin', space, entry) },
      collabLeave: (space, entry) => who.f('collabLeave', space, entry),
      collabSend: (space, entry, bytes, to) => who.f('collabSend', space, entry, bytes, to)
    }
  }
  const lib = { Y, Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates }
  const user = (name) => ({ name, color: '#000', colorLight: '#fff' })
  const ca = await startCollab({ api: pageOf(a), space: s.key, entry: note.id, text: big, lib, user: user('a') })
  const cb = await startCollab({ api: pageOf(b), space: s.key, entry: note.id, text: big, lib, user: user('b') })
  await Promise.all([ca.ready, cb.ready])
  t.ok(await eventually(() => ca.peers().length === 1 && cb.peers().length === 1, 60000, 100), 'each sees the other')
  t.is(ca.ytext.toString(), big, 'the file once, not twice')
  t.is(cb.ytext.toString(), big)
  ca.ytext.insert(0, 'from a: ')
  cb.ytext.insert(cb.ytext.length, 'from b')
  t.ok(await eventually(() => ca.ytext.toString() === cb.ytext.toString() && ca.ytext.toString().startsWith('from a: ') && ca.ytext.toString().endsWith('from b'), 30000, 100), 'edits made together are both kept, the same for both')
  t.alike([ca.leader(), cb.leader()].sort(), [false, true], 'one of them writes the file')
  await ca.destroy(); await cb.destroy()
})
