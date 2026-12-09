// shell/bridge.js: a site page's calls, the questions they raise and the subscriptions they leave, against a fake
// engine, with no Electron and no phone (both platforms' shells run this one module).
import test from 'brittle'
import { createBridge } from '../shell/bridge.js'

const manifest = { title: 'Chat', permissions: ['notifications'], notifications: [{ place: 'x' }] }
const refuse = (code) => Object.assign(new Error(code), { code })

/** @param {Record<string, (p: any, calls: any[]) => any>} handlers */
function setup (handlers = {}) {
  const calls = []
  const sent = []
  const asked = []
  const gone = new Set()
  const state = { yes: true }
  const rpc = { request: async (method, params) => { calls.push([method, params]); return handlers[method]?.(params, calls) ?? {} } }
  const core = createBridge({
    rpc: () => rpc,
    manifestOf: () => manifest,
    confirm: async (message) => { asked.push(message); return state.yes },
    deliver: (tab, id, data) => sent.push([tab.name, id, data]),
    gone: (tab) => gone.has(tab)
  })
  return { core, calls, sent, asked, gone, state, named: (m) => calls.filter(([n]) => n === m) }
}
const a = { name: 'a' }
const b = { name: 'b' }
const from = { key: 'k' }

test('a call refused for the identity, then the contacts, asks each once and then goes through', async (t) => {
  let consented = false
  let permitted = false
  const s = setup({
    'site.consent': () => { consented = true },
    'site.permit': (p) => { if (p.permission === 'contacts') permitted = true },
    'site.call': () => { if (!consented) throw refuse('NEEDS_CONSENT'); if (!permitted) throw refuse('NEEDS_PERMISSION'); return 'ok' }
  })
  t.is(await s.core.call(a, from, { op: 'call', method: 'contacts.list' }), 'ok')
  t.alike(s.asked.filter((q) => !q.includes('notify')), ['Let "Chat" use your identity?', 'Let "Chat" see and manage your contacts?'])
  t.ok(s.asked.some((q) => q.includes('notify you')), 'a site that declares notifications is asked once the identity is allowed')
})

test('a refused identity is asked once, and the call fails', async (t) => {
  const s = setup({ 'site.call': () => { throw refuse('NEEDS_CONSENT') } })
  s.state.yes = false
  await t.exception(() => s.core.call(a, from, { op: 'call', method: 'contacts.list' }), /NEEDS_CONSENT/)
  t.is(s.asked.length, 1)
  t.alike(s.named('site.consent')[0][1], { key: 'k', allow: false })
})

test('the permission asked is the one the call is about', async (t) => {
  for (const [msg, what] of [
    [{ op: 'call', method: 'files.list' }, 'see and change the files'],
    [{ op: 'call', method: 'projects.list' }, 'edit and publish your projects'],
    [{ op: 'on', event: 'files:changed' }, 'see and change the files'],
    [{ op: 'on', event: 'projects' }, 'edit and publish your projects'],
    [{ op: 'call', method: 'contacts.list' }, 'see and manage your contacts']
  ]) {
    let permitted = false
    const s = setup({ 'site.permit': (p) => { if (p.permission !== 'notifications') permitted = true }, 'site.call': () => { if (!permitted) throw refuse('NEEDS_PERMISSION'); return 1 }, 'site.on': () => { if (!permitted) throw refuse('NEEDS_PERMISSION'); return { id: 1 } } })
    await s.core.call(a, from, msg)
    t.ok(s.asked[0].includes(what), JSON.stringify(msg))
  }
})

test('live updates go to the page that subscribed, those that came first are kept for it', async (t) => {
  const s = setup({ 'site.live': () => { s.core.route('live', { id: 7, items: [1], complete: false }); return { id: 7 } } })
  await s.core.call(a, from, { op: 'live', method: 'list' })
  t.alike(s.sent, [['a', 7, { items: [1], complete: false }]])
  s.core.route('event', { id: 7, data: 'x' })
  t.alike(s.sent[1], ['a', 7, 'x'])
  t.is(s.core.route('closing', {}), false, 'other events are not its')
  s.gone.add(a)
  s.core.route('event', { id: 7, data: 'y' })
  t.is(s.sent.length, 2, 'nothing goes to a closed tab')
})

test("a page's load stops its subscriptions; another page can't stop them", async (t) => {
  const s = setup({ 'site.live': () => ({ id: 7 }) })
  await s.core.call(a, from, { op: 'live', method: 'list' })
  t.is(await s.core.call(b, from, { op: 'off', id: 7 }), false)
  t.is(s.named('site.off').length, 0)
  await s.core.call(b, from, { op: 'page' })
  t.is(s.named('site.off').length, 0, "another tab's load leaves it")
  await s.core.call(a, from, { op: 'page' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  t.alike(s.named('site.off')[0][1], { id: 7 })
  t.is(s.core.subscribers.size, 0)
})

test('a subscription answered after its page left is stopped', async (t) => {
  let release
  const s = setup({ 'site.live': () => new Promise((resolve) => { release = () => resolve({ id: 9 }) }) })
  const pending = s.core.call(a, from, { op: 'live', method: 'list' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  await s.core.call(a, from, { op: 'page' }) // the page reloaded meanwhile
  release()
  await pending
  await new Promise((resolve) => setTimeout(resolve, 10))
  t.is(s.core.subscribers.has(9), false)
  t.alike(s.named('site.off')[0][1], { id: 9 })
})

test("viewing: the page's own app's conversation is marked read, and only a conversation or null is accepted", async (t) => {
  const s = setup()
  let looked = 0
  const core = createBridge({ rpc: () => ({ request: async (m, p) => { s.calls.push([m, p]) } }), manifestOf: () => manifest, confirm: async () => true, deliver () {}, gone: () => false, onViewing: () => looked++, tap: { marked: (p) => s.sent.push(p) } })
  t.is(await core.readViewed(a, 'k'), null, 'nothing shown, nothing to read')
  t.is(await core.call(a, from, { op: 'viewing', instance: 'conv' }), true)
  t.is(looked, 1)
  t.is(await core.readViewed(a, 'k'), 'conv')
  t.alike(s.named('notify.read')[0][1], { place: 'conv', app: 'k' })
  t.is(await core.readViewed(a, 'k', false), 'conv')
  t.alike(s.named('notify.read')[1][1], { place: 'conv' }, 'unscoped for the control run only')
  t.alike(s.sent, ['conv', 'conv'])
  await t.exception(() => core.call(a, from, { op: 'viewing', instance: 5 }), /instance key or null/)
  t.is(await core.readViewed(b, 'k'), null, "another tab's page shows nothing")
})

test("the platform's hook may change a call or answer it, and sees its result", async (t) => {
  const s = setup({ 'site.call': (p) => p.args })
  const seen = []
  t.alike(await s.core.call(a, from, { op: 'call', method: 'projects.openFolder', args: [] }, { before: async (m, params) => { params.args = ['/picked'] }, after: (m, r) => seen.push(r) }), ['/picked'])
  t.alike(seen, [['/picked']])
  t.is(await s.core.call(a, from, { op: 'call', method: 'projects.closePreview' }, { before: async () => ({ value: false }) }), false)
  t.is(s.named('site.call').length, 1, 'answered without the engine')
  await t.exception(() => s.core.call(a, from, { op: 'nope' }), /unknown call/)
})
