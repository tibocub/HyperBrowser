// The Files app's adapter contract (sites/files/lib/api.js): the same assertions on the mock and on the real
// hyper.files (the engine over SwarmFS), so one drops in for the other (spec 038).
import test from 'brittle'
import b4a from 'b4a'
import { engine, siteFolder, tmpDir } from './helpers.js'
import { createMock } from '../sites/files/lib/mock.js'
import { codeOf } from '../sites/files/lib/logic.js'

/** hyper.files as the preload gives it: calls by name, the seed group nested. */
async function real (t) {
  const e = await engine(t)
  const { key } = await e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: { title: 'Files', permissions: ['space', 'files'] } }) })
  await e.rpc.request('site.open', { key })
  await e.rpc.request('site.consent', { key, allow: true })
  await e.rpc.request('site.permit', { key, permission: 'files', allow: true })
  const call = (method) => (...args) => e.rpc.request('site.call', { key, method: 'files.' + method, args })
  // download(space, ids) is the page's: the folder is the shell's dialog's, here a temp one
  const download = (space, ids) => call('download')(space, ids, tmpDir(t, 'download'))
  return new Proxy({ download, seed: new Proxy({}, { get: (_, m) => call('seed.' + m) }) }, { get: (o, m) => m === 'then' ? undefined : o[m] ?? call(m) })
}

/** @param {any} api */
async function contract (t, api) {
  const space = await api.create('Contract')
  t.alike([space.name, space.role, typeof space.key, space.state], ['Contract', 'owner', 'string', 'ok'], 'create')
  t.ok((await api.spaces()).some((s) => s.key === space.key), 'spaces')
  const a = await api.mkdir(space.key, space.key, 'Docs')
  t.alike([a.kind, a.name, a.parent], ['folder', 'Docs', space.key], 'mkdir')
  t.is(codeOf(await api.mkdir(space.key, space.key, 'Docs').catch((e) => e)), 'EXISTS')
  t.is(codeOf(await api.mkdir(space.key, space.key, 'a/b').catch((e) => e)), 'INVALID_NAME')
  const b = await api.mkdir(space.key, a.id, 'Inner')
  t.is(codeOf(await api.move(space.key, a.id, b.id).catch((e) => e)), 'MOVE_INTO_SELF')
  t.is((await api.rename(space.key, b.id, 'Renamed')).name, 'Renamed', 'rename')
  t.is((await api.move(space.key, b.id, space.key)).parent, space.key, 'move')
  const top = await api.list(space.key, space.key)
  t.alike(top.items.map((e) => e.name).sort(), ['Docs', 'Renamed'])
  t.is(typeof top.complete, 'boolean')
  t.is((await api.get(space.key, b.id)).name, 'Renamed', 'get')
  await api.remove(space.key, b.id)
  t.alike((await api.list(space.key, space.key)).items.map((e) => e.name), ['Docs'], 'remove')
  t.is(codeOf(await api.get(space.key, 'nothing-here').catch((e) => e)), 'NOT_FOUND')
  t.ok(Array.isArray(await api.bin(space.key)), 'bin')
  t.ok(Array.isArray(await api.trash()), 'trash')
  t.alike(Object.keys(await api.storage()).sort(), ['free', 'held', 'total'], 'storage')
  const set = await api.settings()
  t.alike([typeof set.deviceName, typeof set.minFree], ['string', 'number'], 'settings')
  t.ok((await api.devices()).some((d) => d.current), 'devices')
  t.ok((await api.members(space.key)).some((m) => m.you && m.role === 'owner'), 'members')
  const got = await api.download(space.key, [a.id])
  t.alike([typeof got.path, got.count], ['string', 0], 'download: a folder with no files')
  t.is(codeOf(await api.download(space.key, ['nothing-here']).catch((e) => e)), 'NOT_FOUND', 'download: no such entry')
  await api.cancel('nothing-is-fetching')
  const bw = await api.bandwidth()
  t.alike(Object.keys(bw).sort(), ['down', 'downRate', 'limit', 'up', 'upRate'], 'bandwidth')
  const off = api.on('change', () => {})
  t.is(typeof off, typeof (() => {}), 'on gives an off function')
  // stars: the person's own marks, newest first, undone by `on: false`
  t.alike(await api.starred(), [], 'nothing starred at first')
  t.is(await api.star(space.key, a.id), true, 'star')
  await api.star(space.key, a.id)
  t.alike((await api.starred()).map((x) => [x.space, x.spaceName, x.entry.name]), [[space.key, 'Contract', 'Docs']], 'starred: once, with the space')
  t.is(codeOf(await api.star(space.key, 'nothing-here').catch((e) => e)), 'NOT_FOUND', 'star: no such entry')
  await api.star(space.key, a.id, false)
  t.alike(await api.starred(), [], 'unstar')
  // copy and move between spaces: folders deep, a taken name gets a number, a move removes the originals after
  const other = await api.create('Contract 2')
  const inner = await api.mkdir(space.key, a.id, 'Inside')
  const copied = await api.copy(space.key, [a.id], other.key, other.key)
  t.alike(copied.map((x) => [x.name, x.kind, x.parent]), [['Docs', 'folder', other.key]], 'copy into another space')
  t.alike((await api.list(other.key, copied[0].id)).items.map((x) => x.name), ['Inside'], 'a folder is copied with what is under it')
  t.is((await api.copy(space.key, [a.id], other.key, other.key))[0].name, 'Docs 2', 'a taken name gets a number')
  t.is((await api.copy(space.key, [a.id], space.key, space.key))[0].name, 'Docs 2', 'a copy in the same space')
  t.ok((await api.list(space.key, space.key)).items.some((x) => x.id === a.id), 'the original stays')
  const moved = await api.moveTo(space.key, [inner.id], other.key, other.key)
  t.is(moved[0].name, 'Inside')
  t.absent((await api.list(space.key, a.id)).items.some((x) => x.id === inner.id), 'a move removes the original')
  t.is(codeOf(await api.copy(space.key, ['nothing-here'], other.key, other.key).catch((e) => e)), 'NOT_FOUND', 'copy: no such entry')
  await api.leave(other.key)
  // folder rules, history, revert, kept versions
  const rules = await api.mkdir(space.key, space.key, 'Policies')
  t.alike(await api.folderRule(space.key, rules.id), { rule: null, effective: null }, 'no rule at first')
  t.is(await api.canWrite(space.key, rules.id), true, 'canWrite')
  await api.setFolderRule(space.key, rules.id, { minRole: 'admin' })
  const ruled = await api.folderRule(space.key, rules.id)
  t.alike([ruled.rule.minRole, ruled.effective.folder], ['admin', rules.id], 'setFolderRule, folderRule')
  t.is(await api.canWrite(space.key, rules.id), true, 'the owner always writes')
  const meHere = (await api.members(space.key, rules.id)).find((m) => m.you)
  t.alike(meHere.write.allowed, true, 'members(folder) says who writes')
  t.is(codeOf(await api.setFolderRule(space.key, rules.id, { minRole: 'nobody' }).catch((e) => e)), 'NOT_FOUND', 'a role the space has')
  await api.setFolderRule(space.key, rules.id, {})
  t.is((await api.folderRule(space.key, rules.id)).rule, null, 'an empty rule removes it')
  const past = await api.history(space.key, space.key)
  t.ok(past.items.some((c) => c.name === 'Docs' && c.changes.includes('added') && c.by.identity), 'history: newest first, what and who')
  t.ok(past.items.every((c, i) => !i || past.items[i - 1].time >= c.time), 'in order')
  t.is(codeOf(await api.restore(space.key, 'nothing-here', 1).catch((e) => e)), 'NOT_FOUND', 'restore a version of nothing')
  const report = await api.revertFolder(space.key, space.key, Date.now())
  t.alike([Array.isArray(report.restored), Array.isArray(report.failed), typeof report.skipped], [true, true, 'number'], 'revertFolder reports')
  t.is(await api.keepVersions(space.key), 30, 'keepVersions')
  await api.setKeepVersions(space.key, 7)
  t.is(await api.keepVersions(space.key), 7, 'setKeepVersions')
  t.is(codeOf(await api.setKeepVersions(space.key, -1).catch((e) => e)), 'INVALID_PARAMS')
  await api.seed.setMode(space.key, 'mirror')
  const st = await api.seed.status()
  t.alike(Object.keys(st).filter((k) => ['cap', 'used', 'spaces'].includes(k)).sort(), ['cap', 'spaces', 'used'], 'seed.status')
  const mine = st.spaces.find((s) => s.key === space.key)
  t.alike([mine.mode, typeof mine.used.total], ['mirror', 'number'], 'seed.setMode')
  await api.seed.setCap(null, 1e9)
  t.is((await api.seed.status()).cap, 1e9, 'seed.setCap')
  await api.seed.setCap(null, null)
  await api.leave(space.key)
  t.absent((await api.spaces()).some((s) => s.key === space.key), 'leave')
}

test('contract: the mock', async (t) => {
  await contract(t, createMock({ latency: 0, fetchMs: 0, events: false, big: 10 }))
})

test('contract: the real hyper.files', async (t) => {
  t.timeout(120000)
  const api = await real(t)
  // on() is a subscription: the preload's; here the call itself is what the shell would make
  api.on = () => () => {}
  await contract(t, api)
})

test('the mock edits text as the real one does: a save is the next version, a stale base is a conflict, a folder is refused', async (t) => {
  const api = createMock({ latency: 0, fetchMs: 0, events: false })
  const welcome = (await api.list('studio', 'studio')).items.find((e) => e.name === 'Welcome.md')
  const first = await api.read('studio', welcome.id)
  t.alike([first.name, typeof first.hash, first.bytes instanceof Uint8Array], ['Welcome.md', 'string', true])
  const saved = await api.write('studio', welcome.id, b4a.from('new'), first.hash)
  t.not(saved.hash, first.hash)
  t.is(b4a.toString((await api.read('studio', welcome.id)).bytes), 'new')
  t.is(codeOf(await api.write('studio', welcome.id, b4a.from('late'), first.hash).catch((e) => e)), 'CONFLICT')
  t.is(await (await api.write('studio', welcome.id, b4a.from('mine'), null)).hash !== saved.hash, true, 'without a base it overwrites')
  const folder = (await api.list('studio', 'studio')).items.find((e) => e.kind === 'folder')
  t.is(codeOf(await api.read('studio', folder.id).catch((e) => e)), 'INVALID_PARAMS')
})
