import test from 'brittle'
import { parse, defaults } from '../engine/helper-config.js'
import { helper } from '../engine/helper.js'
import { rankOf, seed } from '../engine/seed.js'
import { engine, codeOf } from './helpers.js'

const KEY = 'ycexw7hb3cqmckdtsewjxgnxnnjom3t6ofqmkq1hgqxqaceutmro'

test('rank: mirrored spaces first, rare ones by health (unknown worst), browse asks for no slot', (t) => {
  t.is(rankOf({ mode: 'mirror', health: 0.2 }), 0)
  t.ok(rankOf({ mode: 'rare', health: 0.2 }) < rankOf({ mode: 'rare', health: 0.9 }), 'the less healthy first')
  t.is(rankOf({ mode: 'rare', health: null }), 1, 'unknown health counts as the worst')
  t.ok(rankOf({ mode: 'rare', health: 1 }) > rankOf({ mode: 'mirror', health: 0 }), 'rare after mirror')
  t.is(rankOf({ mode: 'browse', health: 1 }), null)
})

test('config: space lines, rare needs a cap, bad lines logged and ignored', (t) => {
  const { values, errors } = parse(`space = ${KEY} rare 20GB
space = ${KEY} full
space = ${KEY} off
space = ${KEY} rare
space = ${KEY} full 0.01
space = ${KEY} some 5
space = nope rare 5
`)
  t.alike(values.space, [`${KEY} rare 20`, `${KEY} full -`, `${KEY} off -`])
  t.is(errors.length, 4, errors.join('; '))
  t.alike(defaults('x').space, [])
  t.is(parse('upload = 2.5').values.upload, 2.5)
  t.is(parse('upload = 0').errors.length, 1, 'too small')
  t.is(defaults('x').upload, null)
})

test('seed.* calls: status, checks, pause; a page cannot call them', async (t) => {
  t.timeout(120000)
  const e = await engine(t)
  const s = await e.rpc.request('seed.status')
  t.alike([s.paused, s.spaces.length], [false, 0])
  t.is(await codeOf(e.rpc.request('seed.setMode', { space: 5, mode: 'rare' })), 'INVALID_PARAMS')
  t.is(await codeOf(e.rpc.request('seed.setCap', { space: null, bytes: -1 })), 'INVALID_PARAMS')
  t.is(await codeOf(e.rpc.request('seed.setMode', { space: KEY, mode: 'rare' })), 'NOT_FOUND', 'no such space here')
  t.is(await codeOf(e.rpc.request('seed.pause', { on: 'yes' })), 'INVALID_PARAMS')
  t.is(await codeOf(e.rpc.request('seed.setWanted', { space: KEY, seeders: 'many' })), 'INVALID_PARAMS')
  t.is(await codeOf(e.rpc.request('seed.setWanted', { space: KEY, seeders: 2 })), 'NOT_FOUND', 'no such space here')
  t.is(await codeOf(e.rpc.request('seed.setUploadLimit', { bytes: 0 })), 'INVALID_PARAMS')
  t.is(await e.rpc.request('seed.setUploadLimit', { bytes: 250000 }), true)
  t.is(await e.rpc.request('seed.setUploadLimit', { bytes: null }), true)
  await e.rpc.request('seed.pause', { on: true })
  t.is((await e.rpc.request('seed.status')).paused, true, 'on battery')
  await e.rpc.request('seed.pause', { on: false })
  const ring = await e.rpc.request('circles.create', { name: 'C' })
  t.is(await codeOf(e.rpc.request('site.call', { key: ring.key, method: 'seed.status', args: [] })), 'UNKNOWN_METHOD', 'not a site call')
})

test('helper: a space line for a space it has not joined waits; the share also caps what it holds for others', async (t) => {
  t.timeout(120000)
  const h = await engine(t)
  const out = []
  const hp = helper({ rpc: h.rpc, dir: h.dir, preset: '', log: (l) => out.push(l), tick: 3600000 })
  t.teardown(() => hp.close())
  await hp.apply({ ...defaults('test'), apps: 'none', share: 0.5, space: [`${KEY} rare 20`] })
  t.ok(out.some((l) => /not joined yet/.test(l)), out.join(' | '))
  t.is((await h.rpc.request('seed.status')).cap, 0.5e9, 'the share is the device cap')
  const n = out.length
  await hp.apply({ ...defaults('test'), apps: 'none', share: 0.5, space: [`${KEY} rare 20`] })
  t.is(out.length, n, 'said once')
  await hp.apply({ ...defaults('test'), apps: 'none', share: 0.5, upload: 2, space: [`${KEY} rare 20`] })
  t.ok(out.some((l) => l === 'upload: 2 MB/s'), out.join(' | '))
})

test('ranks: each files space gets its rank, a space no longer tracked is forgotten, sites are left to hypergraph', async (t) => {
  const listeners = new Set()
  let spaces = [
    { key: 'a', kind: 'files', mode: 'mirror', health: 1 },
    { key: 'b', kind: 'files', mode: 'rare', health: 0.5 },
    { key: 'c', kind: 'files', mode: 'browse', health: null },
    { key: 's', kind: 'site', mode: 'browse', health: null }
  ]
  const ranks = new Map()
  const sfs = {
    on: (e, fn) => listeners.add(fn),
    off: (e, fn) => listeners.delete(fn),
    seed: { status: async () => ({ spaces }) },
    hg: { setSeedRank: (key, rank) => (rank === undefined ? ranks.delete(key) : ranks.set(key, rank)) }
  }
  const events = []
  const s = seed({ sfs, emit: (name, e) => events.push([name, e.action]), every: 10 })
  t.teardown(() => s.close())
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((resolve) => setTimeout(resolve, 20)) }
  await until(() => ranks.size === 3)
  t.alike([...ranks], [['a', 0], ['b', 1.5], ['c', null]])
  spaces = spaces.filter((x) => x.key !== 'b')
  for (const fn of listeners) fn({ action: 'changed' })
  await until(() => !ranks.has('b'))
  t.alike([...ranks.keys()], ['a', 'c'], 'b forgotten')
  t.alike(events, [['seed', 'changed']], 'the app hears the change too')
})
