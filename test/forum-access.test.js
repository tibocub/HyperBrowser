import test from 'brittle'
import path from 'path'
import { fileURLToPath } from 'url'
import { engine, siteApi, codeOf, eventually } from './helpers.js'
import { forum, watch } from '../sites/forum/lib/forum.js'
import { accessOf, defaults, standing, queue, judge, check, hasLink, shown, inTime } from '../sites/forum/lib/access.js'

const FORUM = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sites', 'forum')
const WAIT = 20000
const HOUR = 3600e3
const DAY = 24 * HOUR

let n = 0
const rec = (type, author, stamp, more = {}) => ({ id: type + ++n, type, author, stamp, ...more })
const ctx = (over = {}) => ({ access: { ...defaults(true) }, threads: [], comments: [], boards: [], applications: [], verdicts: [], releases: [], staff: new Set(['boss']), ...over })
const posts = (who, from, count, every, board = 'b') => Array.from({ length: count }, (_, i) => rec('thread', who, from + i * every, { board, title: 't' + i, text: '' }))

test('settings: the defaults of a private and of a public forum; a private space is never open', (t) => {
  t.alike(defaults(false), { mode: 'private', rate: 0, windowMin: 60, newDays: 7, holdLinks: false, applyDelayH: 24 }, 'private: no limit')
  t.is(defaults(true).rate, 10, 'public: 10 posts')
  t.is(defaults(true).windowMin, 60, 'an hour')
  t.is(accessOf([], true).mode, 'public', 'a public forum with no settings is public')
  t.alike(accessOf([rec('access', 'boss', 5, { mode: 'apply', rate: 3, windowMin: 30, newDays: 2, holdLinks: 1, applyDelayH: 1 })], true), { mode: 'apply', rate: 3, windowMin: 30, newDays: 2, holdLinks: true, applyDelayH: 1 })
  t.is(accessOf([rec('access', 'boss', 5, { mode: 'public' })], false).mode, 'private', 'a private space can\'t be made open by a record')
  t.is(accessOf([rec('access', 'boss', 1, { mode: 'apply' }), rec('access', 'boss', 9, { mode: 'public' })], true).mode, 'public', 'the newest record counts')
  t.is(accessOf([rec('access', 'boss', 1, { mode: 'apply', rate: -4, windowMin: 0 })], true).rate, 10, 'a bad number falls back')
})

test('application states: not applied, pending, refused until, accepted', (t) => {
  const access = { ...defaults(true), mode: 'apply', applyDelayH: 2 }
  const at = (over, now) => standing(ctx({ access, ...over }), 'ann', now)
  t.is(at({}, 100).state, 'none')
  const applied = [rec('application', 'ann', 100, { text: 'hi' })]
  t.alike(at({ applications: applied }, 200), { state: 'pending', since: 100 })
  const refused = [rec('verdict', 'boss', 300, { who: 'ann', approve: 0, reason: 'no' })]
  const s = at({ applications: applied, verdicts: refused }, 400)
  t.alike([s.state, s.until, s.reason], ['refused', 300 + 2 * HOUR, 'no'])
  t.is(at({ applications: [...applied, rec('application', 'ann', 400)], verdicts: refused }, 500).state, 'refused', 'an application made during the delay does not count')
  t.is(at({ applications: [...applied, rec('application', 'ann', 300 + 3 * HOUR)], verdicts: refused }, 300 + 3 * HOUR).state, 'pending', 'after the delay she applies again')
  t.is(at({ verdicts: refused }, 300 + 3 * HOUR).state, 'none', 'and may apply again')
  t.is(at({ applications: applied, verdicts: [...refused, rec('verdict', 'boss', 600, { who: 'ann', approve: 1 })] }, 700).state, 'accepted')
  t.is(standing(ctx({ access, staff: new Set(['ann']) }), 'ann').state, 'accepted', 'staff need no application')
  t.is(standing(ctx({ access: { ...access, mode: 'public' } }), 'ann').state, 'accepted', 'no application in the other modes')
  t.alike(queue(ctx({ access, applications: [rec('application', 'bob', 50, { text: 'b' }), ...applied] }), 200).map((a) => [a.who, a.text]), [['bob', 'b'], ['ann', 'hi']], 'the queue, oldest first')
  t.alike(queue(ctx({ access, applications: applied, verdicts: refused }), 400), [], 'an answered application leaves the queue')
})

test('rate: a new person posts 10 an hour, the 11th is out; staff and old hands are not limited', (t) => {
  const first = 1000 * DAY
  const c = ctx({ threads: posts('ann', first, 11, 60e3) })
  const out = judge(c)
  t.is(out.size, 1, 'one record is out')
  const eleventh = c.threads[10]
  t.is(out.get(eleventh.id).why, 'limit')
  t.is(out.get(eleventh.id).retryAt, first + HOUR, 'she can post again when the first one is an hour old')
  t.is(judge(ctx({ threads: posts('boss', first, 30, 1000) })).size, 0, 'staff are never limited')
  t.is(judge(ctx({ threads: [rec('thread', 'old', first - 30 * DAY, { board: 'b' }), ...posts('old', first, 12, 1000)] })).size, 0, 'someone who is not new is not limited')
  t.is(judge(ctx({ access: { ...defaults(true), rate: 0 }, threads: posts('ann', first, 30, 1000) })).size, 0, 'rate 0: no limit')
  t.is(judge(ctx({ access: { ...defaults(false) }, threads: posts('ann', first, 30, 1000) })).size, 0, 'private forum: none')
  t.is(judge(ctx({ access: { ...defaults(true), mode: 'private' }, threads: posts('ann', first, 30, 1000) })).size, 0, 'private mode: none')
  t.is(judge(ctx({ threads: posts('ann', first, 10, 60e3).concat(posts('ann', first + 2 * HOUR, 10, 60e3)) })).size, 0, 'the next hour starts afresh')
  t.is(judge(ctx({ access: { ...defaults(true), rate: 2, windowMin: 10 }, threads: posts('ann', first, 3, 60e3) })).size, 1, 'the limits are the forum\'s own')
})

test('check: the same verdict before writing, with a plain message and a time', (t) => {
  const now = 1000 * DAY
  const c = ctx({ threads: posts('ann', now - 30 * 60e3, 10, 60e3) })
  const r = check(c, 'ann', { type: 'thread', board: 'b', title: 'x' }, now)
  t.is(r.ok, false)
  t.ok(/again in 30 minutes/.test(r.message), r.message)
  t.is(check(c, 'bob', { type: 'thread', board: 'b', title: 'x' }, now).ok, true, 'someone else may')
  t.is(inTime(90 * 60e3), 'in 2 hours')
  t.is(inTime(5 * 60e3 - 1), 'in 5 minutes')
  const apply = ctx({ access: { ...defaults(true), mode: 'apply' } })
  const stranger = check(apply, 'zed', { type: 'thread', board: 'b', title: 'x' }, now)
  t.ok(!stranger.ok && /apply/.test(stranger.message), 'a stranger is told to apply')
  t.is(check({ ...apply, verdicts: [rec('verdict', 'boss', 1, { who: 'zed', approve: 1 })] }, 'zed', { type: 'thread', board: 'b', title: 'x' }, now).ok, true, 'and may once approved')
})

test('apply mode keeps an unapproved author\'s posts out for everyone', (t) => {
  const c = ctx({ access: { ...defaults(true), mode: 'apply' }, threads: posts('zed', 1000 * DAY, 2, 1000) })
  t.is(judge(c).size, 2)
  const kept = shown(judge(c), c.threads, 'me', false)
  t.is(kept.length, 0)
  t.is(judge({ ...c, verdicts: [rec('verdict', 'boss', 1, { who: 'zed', approve: 1 })] }).size, 0, 'approved: shown')
})

test('links from a new person wait for a moderator; slow mode per board', (t) => {
  const base = 1000 * DAY
  t.ok(hasLink({ text: 'see [x](hyper://k/p)' }) && hasLink({ title: 'https://a.b' }) && !hasLink({ text: 'a plain post' }))
  const linked = rec('thread', 'ann', base, { board: 'b', title: 'look', text: 'https://spam.example' })
  const c = ctx({ access: { ...defaults(true), holdLinks: true }, threads: [linked] })
  t.is(judge(c).get(linked.id).why, 'held')
  t.is(shown(judge(c), c.threads, 'bob', false).length, 0, 'others do not see it')
  t.is(shown(judge(c), c.threads, 'ann', false).length, 1, 'its author does')
  t.is(shown(judge(c), c.threads, 'bob', true).length, 1, 'so does a moderator')
  t.is(judge({ ...c, releases: [rec('release', 'boss', base + 1, { on: linked.id })] }).size, 0, 'let through')
  t.is(judge({ ...c, access: { ...c.access, holdLinks: false } }).size, 0, 'only when the forum asks')
  const old = [rec('thread', 'ann', base - 30 * DAY, { board: 'b' }), linked]
  t.is(judge({ ...c, threads: old }).size, 0, 'a link from someone who is not new is fine')

  const slow = ctx({ boards: [{ id: 'b', slow: 60 }, { id: 'c', slow: 0 }], threads: [rec('thread', 'ann', base, { board: 'b' }), rec('thread', 'ann', base + 10e3, { board: 'b' }), rec('thread', 'ann', base + 20e3, { board: 'c' }), rec('thread', 'ann', base + 70e3, { board: 'b' })] })
  const out = judge(slow)
  t.alike([...out.values()].map((x) => x.why), ['slow'], 'the second post within a minute on board b only')
  t.is([...out.values()][0].retryAt, base + 60e3)
  t.is(judge({ ...slow, staff: new Set(['ann']) }).size, 0, 'moderators are exempt')
})

// the real thing: engines, the forum app's own site.json, a public forum joined by its link
async function setup (t) {
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FORUM })
  await owner.rpc.request('site.open', { key })
  await owner.rpc.request('site.consent', { key, allow: true })
  const root = siteApi(owner, key)
  const made = await root.instances.create('Open forum', { public: true })
  const ownerApi = root.instance(made.key)
  const staffOf = async (api) => new Set((await api.members()).filter((m) => ['owner', 'admin', 'moderator'].includes(m.role)).map((m) => m.identity))
  /** a forum object for a person, with the gate the page gives it */
  const person = async (e, api) => {
    const w = watch(api, () => {})
    let staff = new Set()
    const gate = () => ({ access: accessOf(w.state.access, true), threads: w.state.threads, comments: w.state.comments, boards: w.state.boards, applications: w.state.applications, verdicts: w.state.verdicts, releases: w.state.releases, staff })
    t.teardown(() => w.stop())
    return { f: forum(api, gate), w, refresh: async () => { staff = await staffOf(api) } }
  }
  const owned = await person(owner, ownerApi)
  await owned.refresh()
  const join = async () => {
    const e = await engine(t)
    const info = await ownerApi.info()
    t.ok(info.public && info.link, 'a public forum has a link')
    const o = await e.rpc.request('site.open', { key: info.link })
    t.alike([o.key, o.instance], [key, made.key], 'the public link opens the forum app on that forum, no invite')
    await e.rpc.request('site.consent', { key, allow: true })
    const api = siteApi(e, key).instance(made.key)
    return { e, api, ...(await person(e, api)), identity: (await api.info()).identity }
  }
  return { owner, owned, made, ownerApi, join }
}

test('private: a stranger can\'t get in; public by choice: a link is enough; apply, approve, post', async (t) => {
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FORUM })
  await owner.rpc.request('site.open', { key })
  await owner.rpc.request('site.consent', { key, allow: true })
  const root = siteApi(owner, key)
  const closed = await root.instances.create('Closed forum')
  t.is((await root.instance(closed.key).info()).link, null, 'a private forum has no public link')
  t.ok(await codeOf((await engine(t)).rpc.request('site.open', { key: closed.key, timeout: 3000 })), 'no invite, no way in')

  const { owned, ownerApi, join } = await setup(t)
  const board = await owned.f.makeBoard({ name: 'General', slow: 0 })
  await owned.f.setAccess({ ...defaults(true), mode: 'apply' }, 'public')
  const ann = await join()
  t.ok(await eventually(async () => ann.w.state.boards.length === 1 && ann.w.state.access.length === 1, WAIT), 'she reads the board and the mode')
  const refused = await codeOf(ann.f.post(board.id, { title: 'Hello' }))
  t.is(refused, 'LIMITED', 'a stranger can\'t post in apply mode')
  t.is(await codeOf(ann.f.reply(board.id, null, 'hi')), 'LIMITED')

  await ann.f.apply('I would like to talk about files')
  t.is(await codeOf(ann.f.apply('again')), 'INVALID_INPUT', 'one pending application per person')
  t.ok(await eventually(async () => owned.w.state.applications.length === 1, WAIT), 'the application reaches the owner')
  t.is(queue(ctxOf(owned)).length, 1, 'the queue shows it')

  await owned.f.decide(ann.identity, false, 'not yet')
  t.ok(await eventually(async () => ann.w.state.verdicts.some((v) => v.who === ann.identity), WAIT))
  t.is(standing(ctxOf(ann), ann.identity).state, 'refused')
  t.ok(/again in/.test(await ann.f.apply('please').catch((e) => e.message)), 'she is told when she may apply again')

  await owned.f.decide(ann.identity, true)
  t.ok(await eventually(async () => standing(ctxOf(ann), ann.identity).state === 'accepted', WAIT), 'approved')
  const t1 = await ann.f.post(board.id, { title: 'Hello' })
  t.ok(await eventually(async () => owned.w.state.threads.some((x) => x.id === t1.id), WAIT), 'her post reaches the owner')
  t.is(await codeOf(ann.api.put('verdict', { who: ann.identity, approve: 1, reason: '' })), 'NOT_ALLOWED', 'a member can\'t approve herself')
  t.is(await codeOf(ann.api.put('access', { mode: 'public', rate: 0, windowMin: 1, newDays: 0, holdLinks: 0, applyDelayH: 0 })), 'NOT_ALLOWED', 'nor change the settings')
})

test('public: anyone posts; the limit refuses the 11th post with the time to retry', async (t) => {
  const { owned, join } = await setup(t)
  const board = await owned.f.makeBoard({ name: 'General' })
  const bob = await join()
  t.ok(await eventually(async () => bob.w.state.boards.length === 1, WAIT))
  for (let i = 0; i < 10; i++) await bob.f.post(board.id, { title: 'post ' + i })
  t.ok(await eventually(async () => bob.w.state.threads.length === 10, WAIT))
  const err = await bob.f.post(board.id, { title: 'one too many' }).catch((e) => e)
  t.is(err.code, 'LIMITED')
  t.ok(/post again in (5\d|60) minutes|post again in 1 hour/.test(err.message), err.message)
  t.is(bob.w.state.threads.length, 10, 'nothing was written')
  await owned.f.post(board.id, { title: 'the owner is not limited' })
  t.ok(await eventually(async () => owned.w.state.threads.length === 11, WAIT))
  await owned.f.setAccess({ ...defaults(true), rate: 11 }, 'public')
  t.ok(await eventually(async () => bob.w.state.access.length === 1, WAIT))
  await bob.f.post(board.id, { title: 'now the forum allows 11' })
})

/** @param {{ w: ReturnType<typeof watch>, f: ReturnType<typeof forum> }} p */
function ctxOf (p) {
  const w = p.w.state
  return { access: accessOf(w.access, true), threads: w.threads, comments: w.comments, boards: w.boards, applications: w.applications, verdicts: w.verdicts, releases: w.releases, staff: new Set() }
}
