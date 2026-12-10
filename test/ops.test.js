// shell/ops.js: the window page's engine-backed operations and what a pasted link is for, against a fake engine
// (the desktop frame and the phone's shell both run this one module).
import test from 'brittle'
import { createOps } from '../shell/ops.js'

const GB = 1e9 // the model counts decimal gigabytes

/** @param {Record<string, (p: any) => any>} handlers */
function setup (handlers = {}, { noticed = false, qr = true, yes = true } = {}) {
  const calls = []
  const settings = { qr, circleNoticed: noticed }
  const asked = []
  let saved = 0
  const rpc = { request: async (method, params) => { calls.push([method, params]); if (!handlers[method]) throw Object.assign(new Error('no ' + method), { code: 'NOT_FOUND' }); return handlers[method](params) } }
  const ops = createOps({ rpc: () => rpc, settings: () => settings, save: () => saved++, confirm: async (message, detail, ok, no) => { asked.push([message, ok, no]); return yes } })
  return { ops, calls, settings, asked, saved: () => saved, named: (m) => calls.filter(([n]) => n === m) }
}

test('the engine ops are passed through with their params, and unknown ones are not ops', async (t) => {
  const s = setup({ 'devices.list': () => ['me'], 'devices.add': (p) => p, 'devices.answer': (p) => p, 'holding.get': () => ({ used: 0, free: 10 * GB }), 'circles.rename': (p) => p })
  t.ok(s.ops.has('devices') && s.ops.has('circles.rename') && s.ops.has('holding.set'))
  t.not(s.ops.has('toString') || s.ops.has('nope') || s.ops.has('restart'), true, 'nothing else is one')
  t.alike(await s.ops.run('devices'), ['me'])
  t.alike(await s.ops.run('devices.add', { password: '' }), { password: undefined, qr: true })
  t.alike(await s.ops.run('devices.answer', { id: 3, allow: 'yes' }), { id: 3, allow: false }, 'only true allows')
  t.alike(await s.ops.run('circles.rename', { key: 'k', name: 'n' }), { key: 'k', name: 'n' })
})

test('QR codes: refused when turned off, else the link and its picture', async (t) => {
  const off = setup({}, { qr: false })
  await t.exception(() => off.ops.run('links.qr', { text: 'hyperscape://x' }), /QR codes are turned off/)
  const on = setup({ 'links.make': () => ({ link: 'hyperscape://made' }), 'links.qr': (p) => ({ svg: '<svg ' + p.text + '>' }) })
  t.alike(await on.ops.run('links.qr', { text: 'hyperscape://given' }), { link: 'hyperscape://given', svg: '<svg hyperscape://given>' })
  t.alike(await on.ops.run('links.qr', { kind: 'contact', payload: 'p' }), { link: 'hyperscape://made', svg: '<svg hyperscape://made>' })
})

test('keeping copies for a circle is explained once, and only a yes is remembered', async (t) => {
  const no = setup({ 'holding.get': () => ({ bytes: 5 * GB }), 'circles.create': () => ({ key: 'c' }) }, { yes: false })
  t.is(await no.ops.run('circles.create', { name: 'x' }), null)
  t.is(no.settings.circleNoticed, false)
  t.is(no.named('circles.create').length, 0)
  const yes = setup({ 'holding.get': () => ({ bytes: 5 * GB }), 'circles.create': (p) => p })
  t.alike(await yes.ops.run('circles.create', { name: 'x' }), { name: 'x' })
  await yes.ops.run('circles.create', { name: 'y' })
  t.is(yes.asked.length, 1)
  t.alike(yes.asked[0].slice(1), ['OK', 'Not now'])
  t.is(yes.settings.circleNoticed, true)
  t.is(yes.saved(), 1)
})

test('a pasted circle link joins, and says why when it can not', async (t) => {
  const s = setup({ 'circles.join': (p) => { if (p.link === 'bad') throw Object.assign(new Error('x'), { code: 'INVALID_LINK' }); return { name: 'Team' } } }, { noticed: true })
  t.alike(await s.ops.run('circles.join', { link: '  good ' }), { joined: true, name: 'Team' })
  t.alike(s.named('circles.join')[0][1], { link: 'good' }, 'trimmed')
  const r = await s.ops.run('circles.join', { link: 'bad' })
  t.is(r.joined, false)
  t.ok(r.error, 'a reason for the person')
})

test('invites: the rows for the page, and each contact asked one at a time', async (t) => {
  const s = setup({ 'contacts.inviteToCircle': (p) => { if (p.identity === 'b') throw new Error('refused') } })
  const line = await s.ops.run('circles.inviteContacts', { key: 'c', friends: [{ identity: 'a', name: 'Ann' }, { identity: 'b', name: 'Bob' }] })
  t.is(typeof line, 'string')
  t.ok(line.includes('Ann') || line.includes('Bob'))
  t.is(s.named('contacts.inviteToCircle').length, 2)
  t.alike(await s.ops.run('circles.inviteContacts', { key: 'c', friends: 'not a list' }) && s.named('contacts.inviteToCircle').length, 2, 'nothing is invited from a page that sent no list')
})

test('how much to share: a number the disk can hold, or a reason', async (t) => {
  const s = setup({ 'holding.get': () => ({ used: 0, free: 20 * GB }) })
  t.is((await s.ops.run('share.check', { text: '2' })).bytes, 2 * GB)
  await t.exception(() => s.ops.run('share.check', { text: 'lots' }), /At least 0.1 GB/)
  await t.exception(() => s.ops.run('share.check', { text: '500' }), /free on this disk/)
})

test('a pasted link is an address, a device, a contact, or a circle', async (t) => {
  const kinds = { open: { kind: 'open', payload: 'KEY' }, file: { kind: 'open', payload: 'swarmwire://abc' }, device: { kind: 'device' }, contact: { kind: 'contact' }, circle: { kind: 'circle' } }
  const s = setup({ 'links.parse': (p) => { if (!kinds[p.text]) throw new Error('not a link'); return kinds[p.text] }, 'contacts.add': () => ({}), 'circles.join': () => ({ name: 'Team' }) }, { noticed: true })
  t.alike(await s.ops.link('open'), { open: 'KEY' })
  t.ok((await s.ops.link('file')).say.includes('file link'))
  t.alike(await s.ops.link('device'), { pair: 'device' })
  t.ok((await s.ops.link('contact')).say.includes('Contact request sent'))
  t.is(s.named('contacts.add')[0][1].link, 'contact')
  t.alike(await s.ops.link('circle'), { say: 'You joined "Team".' })
  t.alike(await s.ops.link('rubbish'), { say: 'not a link', warn: true })
})
