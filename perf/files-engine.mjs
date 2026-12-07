// The Files engine side on real SwarmFS (hyper.files, engine/files.js): a folder of N entries listed page by page (the
// app's search walks them the same way), and a big fetch between two devices counted in progress events.
// Prints `PERF <name> <value> <unit>` lines; perf/files.mjs records them.
import fs from 'fs'
import os from 'os'
import path from 'path'
import createTestnet from 'hyperdht/testnet.js'
import { start } from '../engine/index.js'
import { connect, pair } from '../engine/protocol.js'

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : Number(process.argv[i + 1]) }
const N = arg('--entries', 10000)
const MB = arg('--mb', 100)
const FILES = arg('--files', 60)
const tmp = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'hb-perf-files-'))
const testnet = await createTestnet(3)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (fn, ms = 600000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true; throw new Error('timed out') }
const perf = (name, value, unit) => console.log(`PERF ${name} ${Math.round(value)} ${unit}`)

const SITE = path.join(tmp, 'site')
fs.mkdirSync(SITE)
fs.writeFileSync(path.join(SITE, 'site.json'), JSON.stringify({ title: 'Files', permissions: ['space', 'files'] }))
fs.writeFileSync(path.join(SITE, 'index.html'), 'files')

/** An engine with a site allowed `files`; `f(method, ...args)` is hyper.files.<method>; `count` the progress events seen. */
const open = []
async function device (name) {
  const [a, b] = pair()
  start(a)
  const state = { count: 0 }
  const rpc = connect(b, { onEvent: (event) => { if (event === 'event') state.count++ } })
  await rpc.request('init', { dir: path.join(tmp, name), bootstrap: testnet.bootstrap, minFree: 0 })
  const { key } = await rpc.request('site.publish', { folder: SITE })
  await rpc.request('site.open', { key })
  await rpc.request('site.consent', { key, allow: true })
  await rpc.request('site.permit', { key, permission: 'files', allow: true })
  open.push(rpc)
  return { rpc, state, key, f: (method, ...args) => rpc.request('site.call', { key, method: 'files.' + method, args }) }
}

try {
  const a = await device('a')
  const s = await a.f('create', 'Perf')
  const dir = await a.f('mkdir', s.key, s.key, 'Raw')
  let t = performance.now()
  for (let i = 0; i < N; i++) await a.f('mkdir', s.key, dir.id, 'sample-' + String(i).padStart(5, '0'))
  perf('files.engine.make', performance.now() - t, 'ms')
  t = performance.now()
  const first = await a.f('list', s.key, dir.id)
  perf('files.engine.list.first', performance.now() - t, 'ms')
  t = performance.now()
  let seen = 0
  for (let after; ;) {
    const r = await a.f('list', s.key, dir.id, { after, limit: 100 })
    seen += r.items.length
    if (r.items.length < 100) break
    after = r.items[r.items.length - 1].id
  }
  perf('files.engine.list.walk', performance.now() - t, 'ms')
  if (seen !== N || first.items.length !== 100) throw new Error(`listed ${seen} of ${N}`)

  const b = await device('b')
  const src = path.join(tmp, 'big.bin')
  fs.writeFileSync(src, Buffer.alloc(MB * 1024 * 1024, 5))
  await a.rpc.request('site.on', { key: a.key, event: 'files:progress' })
  a.state.count = 0
  t = performance.now()
  const [{ id: big }] = await a.f('drop', s.key, s.key, [src])
  perf(`files.engine.import.${MB}MB`, performance.now() - t, 'ms')
  const du = (d) => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? du(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0) : 0
  perf(`files.engine.import.${MB}MB.extra-disk`, du(path.join(tmp, 'a', 'files')) / 1048576, 'MB') // the bytes kept beside the person's file
  perf('files.engine.import.events', a.state.count, 'events') // copy, hash, announce, done: at most 4 a second
  const code = await a.f('invite', s.key, { role: 'editor', uses: 1 })
  await b.f('join', code)
  await until(async () => (await b.f('list', s.key, s.key)).items.some((e) => e.id === big))
  await b.rpc.request('site.on', { key: b.key, event: 'files:progress' })
  b.state.count = 0
  t = performance.now()
  await b.f('open', s.key, big)
  perf(`files.engine.fetch.${MB}MB`, performance.now() - t, 'ms')
  await sleep(300)
  perf('files.engine.progress.events', b.state.count, 'events')

  // A folder of small files held by the other device, downloaded to a folder of the person's choice: what each file costs
  // besides its bytes (asking, opening, flushing) is the time here.
  const small = path.join(tmp, 'Small')
  fs.mkdirSync(small)
  for (let i = 0; i < FILES; i++) fs.writeFileSync(path.join(small, `f${i}.txt`), Buffer.concat([Buffer.from(`file ${i}
`), Buffer.alloc(2048 + (i * 97) % 4096, i % 251)]))
  const [folder] = await a.f('drop', s.key, s.key, [small])
  await until(async () => (await b.f('list', s.key, folder.id, { limit: 500 })).items.length === FILES)
  const dest = path.join(tmp, 'dest')
  fs.mkdirSync(dest)
  t = performance.now()
  await b.f('download', s.key, [folder.id], dest)
  perf(`files.engine.download.${FILES}-small-files`, performance.now() - t, 'ms')
} finally {
  for (const rpc of open) await rpc.request('close').catch(() => {})
  await testnet.destroy()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 })
}
process.exit(0)
