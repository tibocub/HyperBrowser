// Live rooms (hyper.room): messages between the pages open now, nothing stored.
import test from 'brittle'
import b4a from 'b4a'
import { engine, siteFolder, codeOf, eventually, sleep, text } from './helpers.js'

const SITE = { manifest: { title: 'Live', permissions: ['space'] } }

/** The engine opens the site, says yes, and joins `room`: what it hears, and how it sends. */
async function player (e, key, room) {
  await e.rpc.request('site.open', { key })
  await e.rpc.request('site.consent', { key, allow: true })
  const { id } = await e.rpc.request('site.on', { key, event: 'room:' + room })
  const heard = () => e.events.filter((ev) => ev.event === 'event' && ev.data.id === id).map((ev) => ev.data.data)
  return {
    id,
    heard,
    messages: () => heard().filter((x) => x.type === 'message').map((x) => text(x.data)),
    peers: () => { const here = new Map(); for (const x of heard()) { if (x.type === 'join') here.set(x.device, x.identity); if (x.type === 'leave') here.delete(x.device) } return [...here.keys()] },
    send: (s, opts) => e.rpc.request('site.call', { key, method: 'room.send', args: [room, b4a.from(s), opts] })
  }
}

async function three (t) {
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: siteFolder(t, SITE) })
  const a = await player(owner, key, 'match')
  const second = await engine(t)
  const b = await player(second, key, 'match')
  const third = await engine(t)
  const c = await player(third, key, 'match')
  await eventually(() => a.peers().length === 2 && b.peers().length === 2 && c.peers().length === 2)
  return { owner, second, third, key, a, b, c }
}

test('room: strangers visiting a public site meet; to everyone or to one; rooms stay apart; leaving is said', async (t) => {
  const { second, third, key, a, b, c } = await three(t)
  t.is(await a.send('all'), 2)
  await eventually(() => b.messages().includes('all') && c.messages().includes('all'))
  t.alike(a.messages(), [], 'nobody hears itself')

  const toB = b.heard().find((x) => x.type === 'message')
  t.ok(toB.identity && toB.device, 'a message says who sent it')

  t.is(await b.send('only a', { to: toB.device }), 1)
  await eventually(() => a.messages().includes('only a'))
  await sleep(500)
  t.absent(c.messages().includes('only a'))

  const other = await player(third, key, 'other')
  await a.send('match only')
  await eventually(() => c.messages().includes('match only'))
  t.alike(other.messages(), [])

  await second.rpc.request('site.off', { id: b.id })
  await eventually(() => a.peers().length === 1 && c.peers().length === 1)
  t.is(await a.send('after'), 1)
  t.is(await codeOf(b.send('gone')), 'NOT_FOUND', 'a room left')
})

test('room: size, name and rate are limited', async (t) => {
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: siteFolder(t, SITE) })
  const a = await player(owner, key, 'match')
  t.is(await codeOf(a.send('x'.repeat(16 * 1024 + 1))), 'TOO_BIG')
  t.is(await codeOf(owner.rpc.request('site.on', { key, event: 'room:' + 'n'.repeat(65) })), 'INVALID_PARAMS')
  t.is(await codeOf(owner.rpc.request('site.call', { key, method: 'room.send', args: ['match', 'not bytes'] })), 'INVALID_PARAMS')
  let code = null
  for (let i = 0; i < 2000 && !code; i++) code = await codeOf(a.send('x'))
  t.is(code, 'TOO_MANY')
})
