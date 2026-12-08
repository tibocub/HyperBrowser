import test from 'brittle'
import path from 'path'
import { fileURLToPath } from 'url'
import { engine, siteApi, codeOf, eventually } from './helpers.js'
import { publish } from '../engine/publish.js'
import { forum, watch } from '../sites/forum/lib/forum.js'
import { accessOf, standing } from '../sites/forum/lib/access.js'

const FORUM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sites', 'forum')
const WAIT = 20000

// the owner publishes with access 'apply'; a stranger joins by the link alone, reads, and can't write until approved
async function opens (t, owner, r) {
  const ownerApi = siteApi(owner, r.key).instance(r.instance)
  const info = await ownerApi.info()
  t.ok(info.public && info.link, 'the forum is public')
  const mine = watch(ownerApi, () => {})
  t.teardown(() => mine.stop())
  const board = await forum(ownerApi, () => ({})).makeBoard({ name: 'General', slow: 0 })

  const e = await engine(t)
  const o = await e.rpc.request('site.open', { key: info.link, timeout: 30000 })
  t.alike([o.key, o.instance], [r.key, r.instance], 'the link opens the forum, no invite')
  await e.rpc.request('site.consent', { key: r.key, allow: true })
  const api = siteApi(e, r.key).instance(r.instance)
  const w = watch(api, () => {})
  t.teardown(() => w.stop())
  const gate = () => ({ access: accessOf(w.state.access, true), threads: w.state.threads, comments: w.state.comments, boards: w.state.boards, applications: w.state.applications, verdicts: w.state.verdicts, releases: w.state.releases, staff: new Set() })
  t.ok(await eventually(async () => w.state.boards.length === 1 && w.state.access.length === 1, WAIT), 'she reads the board and the mode')
  t.is(gate().access.mode, 'apply')
  t.is(await codeOf(forum(api, gate).post(board.id, { title: 'Hello' })), 'LIMITED', 'she can\'t write before approval')
  t.is(standing(gate(), (await api.info()).identity).state, 'none')
}

test('publish --access apply: a fresh forum opens, a stranger reads and can\'t write', async (t) => {
  t.timeout(120000)
  const owner = await engine(t)
  const r = await publish(owner.rpc, FORUM, { instance: 'Official', access: 'apply' })
  t.ok(r.instanceCreated)
  await opens(t, owner, r)
})

test('publish --access apply: an already-private forum opens, and a rerun leaves the owner\'s changes', async (t) => {
  t.timeout(120000)
  const owner = await engine(t)
  const first = await publish(owner.rpc, FORUM, { instance: 'Official' })
  t.is((await siteApi(owner, first.key).instance(first.instance).info()).public, false, 'private by default')
  const r = await publish(owner.rpc, FORUM, { instance: 'Official', access: 'apply' })
  t.is(r.instance, first.instance, 'the same forum')
  t.ok(!r.instanceCreated)
  await opens(t, owner, r)

  const api = siteApi(owner, r.key).instance(r.instance)
  await api.put('access', { mode: 'public', rate: 10, windowMin: 60, newDays: 7, holdLinks: 0, applyDelayH: 24 })
  await publish(owner.rpc, FORUM, { instance: 'Official', access: 'apply' })
  const latest = (await api.query('access').latest(5)).items.sort((a, b) => b.stamp - a.stamp)[0]
  t.is(latest.mode, 'public', 'a rerun does not set the mode again')
})
