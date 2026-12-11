// The shell's answers for the viewer's files (shell/media.js): grants, types, and byte ranges.
import test from 'brittle'
import fs from 'fs'
import path from 'path'
import { tmpDir } from './helpers.js'

// The shell is Electron's, on Node: crypto and streams are not Bare's. Each test loads it only where it can run.
/* global Bare */
const bare = typeof Bare !== 'undefined'
const load = () => import('../shell/media.js')

const text = async (stream) => stream ? Buffer.from(await new Response(stream).arrayBuffer()).toString() : ''

test('types: only what Chromium shows or plays; the name decides, not the path', async (t) => {
  if (bare) return t.pass('Electron only')
  const { createGrants, typeOf } = await load()
  t.is(typeOf('Holiday.JPG'), 'image/jpeg')
  t.is(typeOf('a.b.mp4'), 'video/mp4')
  t.is(typeOf('song.flac'), 'audio/flac')
  t.is(typeOf('run.exe'), null)
  t.is(typeOf('noextension'), null)
  const grants = createGrants()
  t.is(grants.grant('/x/y', 'script.js'), null, 'a type that is not shown gets no address')
  t.is(grants.grant('/x/y', 'DOOM.WAD', true).type, 'application/octet-stream', 'bytes for a page\'s code: any name, never shown as its name says')
  t.is(grants.grant('/x/y', 'a.html', true).type, 'application/octet-stream')
  const g = grants.grant('/x/y', 'a.png')
  t.ok(g && /^[0-9a-f]{32}$/.test(g.token), 'a random token')
  t.alike(grants.get(g.token), { file: '/x/y', type: 'image/png' })
  t.is(grants.get('nope'), null)
})

test('a grant table is bounded: the oldest go first', async (t) => {
  if (bare) return t.pass('Electron only')
  const { createGrants } = await load()
  const grants = createGrants()
  const first = grants.grant('/f', 'a.png')
  for (let i = 0; i < 205; i++) grants.grant('/f' + i, 'a.png')
  t.is(grants.get(first.token), null)
})

test('ranges: from, to, the tail, past the end, nonsense', async (t) => {
  if (bare) return t.pass('Electron only')
  const { parseRange } = await load()
  t.alike(parseRange('bytes=0-3', 10), { start: 0, end: 3 })
  t.alike(parseRange('bytes=4-', 10), { start: 4, end: 9 })
  t.alike(parseRange('bytes=-3', 10), { start: 7, end: 9 })
  t.alike(parseRange('bytes=8-99', 10), { start: 8, end: 9 }, 'an end past the file is the end')
  t.is(parseRange('bytes=10-', 10), 'unsatisfiable')
  t.is(parseRange('bytes=5-2', 10), 'unsatisfiable')
  t.is(parseRange(null, 10), 'whole')
  t.is(parseRange('bytes=0-1,4-5', 10), 'whole', 'several ranges: the whole file')
  t.is(parseRange('items=0-1', 10), 'whole')
})

test('respond: 200 whole, 206 with the right bytes and headers, 416 past the end', async (t) => {
  if (bare) return t.pass('Electron only')
  const { respond } = await load()
  const dir = tmpDir(t, 'media')
  const file = path.join(dir, 'a.mp4')
  fs.writeFileSync(file, '0123456789')
  const grant = { file, type: 'video/mp4' }

  const whole = await respond(grant, null)
  t.alike([whole.status, whole.headers['content-length'], whole.headers['accept-ranges'], whole.headers['content-type']], [200, '10', 'bytes', 'video/mp4'])
  t.is(await text(whole.body), '0123456789')

  const part = await respond(grant, 'bytes=2-5')
  t.alike([part.status, part.headers['content-range'], part.headers['content-length']], [206, 'bytes 2-5/10', '4'])
  t.is(await text(part.body), '2345')
  t.is(await text((await respond(grant, 'bytes=-3')).body), '789', 'the tail')

  const past = await respond(grant, 'bytes=20-')
  t.alike([past.status, past.headers['content-range']], [416, 'bytes */10'])
  t.is(await respond({ file: path.join(dir, 'gone.mp4'), type: 'video/mp4' }, null).then(() => 'served', (e) => e.code), 'ENOENT', 'a file that went is an error the caller answers 404 to')

  fs.writeFileSync(path.join(dir, 'p.svg'), '<svg/>')
  const svg = await respond({ file: path.join(dir, 'p.svg'), type: 'image/svg+xml' }, null)
  t.ok(/sandbox/.test(svg.headers['content-security-policy']), 'an SVG is an image only: no script however it is opened')
})

test('a source grant: ranges answered a piece at a time from reads of the source, none after the end', async (t) => {
  if (bare) return t.pass('Electron only')
  const { createGrants, respond } = await load()
  const data = Buffer.from('0123456789'.repeat(100000)) // 1 MB: several pieces
  const reads = []
  const source = { size: data.length, read: async (offset, length) => { reads.push([offset, length]); return data.subarray(offset, offset + length) } }
  const grants = createGrants()
  const made = grants.grantSource(source, 'movie.mp4')
  t.is(grants.grantSource(source, 'run.exe'), null, 'a type that is not shown gets no address')
  const grant = grants.get(made.token)
  const part = await respond(grant, 'bytes=999990-1000019')
  t.alike([part.status, part.headers['content-range'], part.headers['content-length']], [206, 'bytes 999990-1000019/1000000'.replace('1000019', '999999'), '10'])
  t.is(await text(part.body), '0123456789', 'the end of the file, 10 bytes')
  t.alike(reads, [[999990, 10]], 'only what was asked for was read')
  reads.length = 0
  const whole = await respond(grant, null)
  const body = Buffer.from(await new Response(whole.body).arrayBuffer())
  t.is(body.length, 1000000)
  t.ok(reads.length >= 4 && reads.every(([, n]) => n <= 256 * 1024), `read in pieces: ${reads.length} reads`)
})

