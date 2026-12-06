// The Files app's co-editing (sites/files/lib/collab.js, frames.js) on Yjs, two or three editors joined by a fake live room.
import test from 'brittle'
import { cut, Parts, KIND, PART } from '../sites/files/lib/frames.js'

// Yjs needs node:crypto, which Bare has not: the framing runs on both, the rest on Node
const Y = typeof Bare === 'undefined' ? await import('yjs') : null
const { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } = Y ? await import('y-protocols/awareness') : {}
const { startCollab } = Y ? await import('../sites/files/lib/collab.js') : {}
const lib = { Y, Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates }
const solo = (name, fn) => test(name, Y ? fn : (t) => t.pass('skipped on Bare: Yjs needs node:crypto'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** One room of the engine, in memory: what a device sends reaches the others in it, in order, a moment later. */
function room () {
  const members = new Map() // device -> listener
  const api = (device) => ({
    on: (event, fn) => { members.set(device, fn); return () => { if (members.get(device) === fn) members.delete(device) } },
    async collabJoin () {
      const mine = members.get(device)
      for (const [d, fn] of members) if (d !== device) { fn({ type: 'join', space: 's', entry: 'e', device, identity: 'id-' + device }); mine({ type: 'join', space: 's', entry: 'e', device: d, identity: 'id-' + d }) }
      return { device }
    },
    async collabLeave () { members.delete(device); for (const [d, g] of members) if (d !== device) g({ type: 'leave', space: 's', entry: 'e', device, identity: 'id-' + device }) },
    async collabSend (space, entry, data, to) {
      let n = 0
      for (const [d, fn] of members) if (d !== device && (!to || to === d)) { n++; setTimeout(() => fn({ type: 'message', space, entry, device, identity: 'id-' + device, data: Uint8Array.from(data) }), 1) }
      return n
    }
  })
  return api
}
const open = (api, device, text) => startCollab({ api: api(device), space: 's', entry: 'e', text, lib, user: { name: device, color: '#000', colorLight: '#fff' } })
const insert = (c, at, s) => c.ytext.insert(at, s)

test('frames: a small message is one, a big one is cut and put together, a lost start is nothing', (t) => {
  const small = cut(KIND.UPDATE, Uint8Array.of(1, 2, 3), 7)
  t.is(small.length, 1)
  const parts = new Parts()
  t.alike(parts.add('a', small[0]), { kind: KIND.UPDATE, payload: Uint8Array.of(1, 2, 3) })
  const big = new Uint8Array(PART * 3 + 5).map((_, i) => i % 251)
  const cuts = cut(KIND.STATE, big, 9)
  t.is(cuts.length, 4)
  t.ok(cuts.every((m) => m.length <= PART + 7))
  const mixed = new Parts()
  t.is(mixed.add('a', cuts[0]), null)
  t.is(mixed.add('b', small[0]).kind, KIND.UPDATE, 'another peer in between')
  t.is(mixed.add('a', cuts[1]), null)
  t.is(mixed.add('a', cuts[2]), null)
  const got = mixed.add('a', cuts[3])
  t.alike([got.kind, got.payload.length, got.payload[300]], [KIND.STATE, big.length, big[300]])
  const lost = new Parts()
  t.is(lost.add('a', cuts[2]), null, 'a part without its start')
  t.is(lost.add('a', Uint8Array.of(99)), null, 'an unknown kind')
  t.is(lost.add('a', new Uint8Array(0)), null, 'nothing')
})

solo('the first editor starts from the file, the next takes the document of those there', async (t) => {
  const api = room()
  const a = await open(api, 'a', 'hello')
  await a.ready
  t.is(a.ytext.toString(), 'hello')
  insert(a, 5, ' world')
  const b = await open(api, 'b', 'hello') // its file is the old text: it must not be added again
  await b.ready
  t.is(b.ytext.toString(), 'hello world')
  insert(b, 0, '>> ')
  await sleep(50)
  t.is(a.ytext.toString(), '>> hello world', 'what the second types reaches the first')
  a.destroy(); b.destroy()
})

solo('editors who start together add the file once, and edits made at the same time all stay', async (t) => {
  const api = room()
  const [a, b, c] = await Promise.all([open(api, 'a', 'one two'), open(api, 'b', 'one two'), open(api, 'c', 'one two')])
  await Promise.all([a.ready, b.ready, c.ready])
  await sleep(100)
  t.alike([a.ytext.toString(), b.ytext.toString(), c.ytext.toString()], ['one two', 'one two', 'one two'], 'the text once, for each')
  insert(a, 0, 'A'); insert(b, 3, 'B'); insert(c, 7, 'C')
  await sleep(100)
  const text = a.ytext.toString()
  t.alike([b.ytext.toString(), c.ytext.toString()], [text, text], 'the same everywhere')
  t.ok(['A', 'B', 'C'].every((x) => text.includes(x)), 'nothing lost: ' + text)
  a.destroy(); b.destroy(); c.destroy()
})

solo('a big document is cut into messages and arrives whole', async (t) => {
  const api = room()
  const big = 'line of text\n'.repeat(20000) // 260 KB
  const a = await open(api, 'a', big)
  await a.ready
  const b = await open(api, 'b', '')
  await b.ready
  t.is(b.ytext.length, big.length)
  t.is(b.ytext.toString(), big)
  a.destroy(); b.destroy()
})

solo('who writes the file: the first of the editors, and the next when it leaves; the others are listed with their cursors', async (t) => {
  const api = room()
  const a = await open(api, 'a', 'x')
  const b = await open(api, 'b', 'x')
  await Promise.all([a.ready, b.ready])
  await sleep(100)
  t.alike([a.leader(), b.leader()], [true, false])
  t.alike(a.peers().map((p) => p.device), ['b'])
  t.alike(b.peers().map((p) => p.identity), ['id-a'])
  t.is(b.awareness.getStates().size, 2, 'both cursors are known')
  a.destroy()
  await sleep(50)
  t.ok(b.leader(), 'the one left writes it')
  t.is(b.peers().length, 0)
  t.is(b.awareness.getStates().size, 1, 'the cursor of who left is gone')
  b.destroy()
})

solo('saved: the others are told the new version', async (t) => {
  const api = room()
  const seen = []
  const a = await startCollab({ api: api('a'), space: 's', entry: 'e', text: 'x', lib, user: { name: 'a', color: '#000', colorLight: '#fff' } })
  const b = await startCollab({ api: api('b'), space: 's', entry: 'e', text: 'x', lib, user: { name: 'b', color: '#000', colorLight: '#fff' }, onSaved: (h) => seen.push(h) })
  await Promise.all([a.ready, b.ready])
  a.saved('abc123')
  await sleep(50)
  t.alike(seen, ['abc123'])
  a.destroy(); b.destroy()
})
