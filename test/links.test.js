import test from 'brittle'
import { buildLink, parseLink, unwrap, qrSvg, QR_TTL } from '../engine/links.js'
import { engine, siteFolder, eventually, bootstrap } from './helpers.js'

const KEY = 'y'.repeat(52)
const CODE = 'ybndrfg8ejkmcpqxot1uwisza345h769'.repeat(3)
const INVITE = 'hg:abcdefghij0123456789'

const SAMPLES = {
  device: CODE,
  invite: INVITE,
  contact: INVITE,
  open: KEY
}

test('links: every kind round-trips', (t) => {
  for (const [kind, payload] of Object.entries(SAMPLES)) {
    const link = buildLink(/** @type {any} */ (kind), payload)
    t.ok(link.startsWith('hyperscape://' + kind + '/'), kind)
    t.alike(parseLink(link), { kind, payload, expires: null }, kind + ' round trip')
  }
  for (const open of ['alice@hg:abc123abc123', 'swarmwire://' + 'ab'.repeat(32) + '?s=10&n=a.txt']) {
    t.is(parseLink(buildLink('open', open)).payload, open, 'open carries ' + open.slice(0, 20))
  }
  t.is(parseLink('  ' + buildLink('open', KEY) + '\n').payload, KEY, 'surrounding spaces are ignored')
})

test('links: a bad, truncated, unknown or expired link is refused plainly', (t) => {
  const code = (fn) => { try { fn() } catch (e) { return e.code } }
  t.is(code(() => parseLink('https://example.com')), 'INVALID_LINK')
  t.is(code(() => parseLink('')), 'INVALID_LINK')
  t.is(code(() => parseLink(null)), 'INVALID_LINK')
  t.is(code(() => parseLink(buildLink('device', CODE).slice(0, 30))), 'INVALID_LINK', 'truncated')
  t.is(code(() => parseLink('hyperscape://open/' + KEY.slice(0, 40))), 'INVALID_LINK', 'a key cut short')
  t.is(code(() => parseLink('hyperscape://open/%E0%A4%A')), 'INVALID_LINK', 'bad escape')
  t.is(code(() => parseLink('hyperscape://teleport/abc')), 'UNKNOWN_KIND')
  t.is(code(() => buildLink('device', 'not a code')), 'INVALID_LINK')
  t.is(code(() => buildLink('nope', KEY)), 'INVALID_LINK')
  try { parseLink('hyperscape://teleport/abc') } catch (e) { t.ok(/update Hyperscape/.test(e.message), 'says what to do') }

  const now = Date.now()
  const fresh = buildLink('device', CODE, { expires: now + QR_TTL })
  t.is(parseLink(fresh, { now }).expires, Math.floor((now + QR_TTL) / 1000) * 1000, 'expiry kept')
  t.is(code(() => parseLink(fresh, { now: now + QR_TTL + 2000 })), 'LINK_EXPIRED', 'expired')
  t.is(code(() => parseLink(buildLink('open', KEY) + '?exp=soon')), 'INVALID_LINK', 'bad time')
})

test('links: unwrap hands a feature its own text', (t) => {
  t.is(unwrap(INVITE, ['invite']), INVITE, 'a plain invite passes through')
  t.is(unwrap(buildLink('invite', INVITE), ['invite']), INVITE, 'a link is opened')
  try { unwrap(buildLink('device', CODE), ['invite']); t.fail() } catch (e) { t.is(e.code, 'WRONG_KIND', 'another kind is refused') }
})

test('links: a QR code is an SVG, and not for nothing', (t) => {
  t.ok(qrSvg(buildLink('device', CODE)).startsWith('<svg'), 'svg')
  t.exception(() => qrSvg(''), /QR/)
  t.exception(() => qrSvg('x'.repeat(5000)), /QR/)
})

test('engine: links.parse, links.make, links.qr and the site call qr', async (t) => {
  const e = await engine(t, { init: false })
  const { key } = { key: KEY }
  await e.rpc.request('init', { dir: e.dir, bootstrap: await bootstrap(t) })
  const { link } = await e.rpc.request('links.make', { kind: 'open', payload: key, qr: true })
  const parsed = await e.rpc.request('links.parse', { text: link })
  t.is(parsed.kind, 'open')
  t.ok(parsed.expires > Date.now(), 'a QR link expires')
  t.ok((await e.rpc.request('links.qr', { text: link })).svg.startsWith('<svg'))
  const bad = await e.rpc.request('links.parse', { text: 'hyperscape://x/y' }).catch((err) => err)
  t.is(bad.code, 'UNKNOWN_KIND')
  const { site } = { site: await e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: { title: 'S' } }) }) }
  const viaSite = await e.rpc.request('site.call', { key: site.key, method: 'qr', args: ['open', key] })
  t.ok(viaSite.svg.startsWith('<svg') && viaSite.link.startsWith('hyperscape://open/'), 'a page can draw a link of what it holds')
  const wrong = await e.rpc.request('circles.join', { link: buildLink('device', CODE) }).catch((err) => err)
  t.is(wrong.code, 'WRONG_KIND', 'a device link is not an invite')
})

test('devices: a QR link pairs a second engine only once the first says yes; refusing shares nothing', async (t) => {
  t.timeout(180000)
  const pc = await engine(t, { deviceName: 'pc' })
  const net = await bootstrap(t)
  const waitFor = (name, pred = () => true) => eventually(() => pc.events.find((x) => x.event === name && pred(x.data)), 60000)

  const first = await pc.rpc.request('devices.add', { qr: true })
  t.ok(first.link.startsWith('hyperscape://device/'), 'a device link')
  t.ok(first.expires - Date.now() <= QR_TTL, 'the QR lives about 2 minutes')
  const refused = await engine(t, { init: false })
  const joining = refused.rpc.request('init', { dir: refused.dir, bootstrap: net, joinCode: first.link, deviceName: 'phone', joinTimeout: 20000 }).catch((err) => err)
  const asked = await waitFor('devices.pair')
  t.is(asked.data.name, 'phone', 'the first device is told the name')
  t.ok(/^\d{6}$/.test(asked.data.short), 'and a short code')
  const joiner = await eventually(() => refused.events.find((x) => x.event === 'devices.joining'), 10000)
  t.is(joiner.data.short, asked.data.short, 'both show the same short code')
  await pc.rpc.request('devices.answer', { id: first.id, allow: false })
  const err = await joining
  t.ok(err instanceof Error || err?.code, 'the join fails')
  t.is((await pc.rpc.request('devices.list')).devices.length, 1, 'nothing shared: still one device')
  t.ok(await waitFor('devices.paired', (d) => d.result === 'refused'), 'told refused')

  const again = await pc.rpc.request('devices.add')
  const laptop = await engine(t, { init: false })
  const ok = laptop.rpc.request('init', { dir: laptop.dir, bootstrap: net, joinCode: again.code, deviceName: 'laptop', joinTimeout: 60000 })
  const asked2 = await eventually(() => pc.events.filter((x) => x.event === 'devices.pair').at(1), 60000)
  await pc.rpc.request('devices.answer', { id: again.id, allow: true })
  const r = await ok
  t.is(r.identity, (await pc.rpc.request('devices.list')).identity, 'allowed: the laptop is the same identity')
  t.ok(asked2)
  t.ok(await waitFor('devices.paired', (d) => d.result === 'added'), 'told added')
  await t.exception(pc.rpc.request('devices.answer', { id: again.id, allow: true }), /no device is waiting/, 'nothing left to answer')
})
