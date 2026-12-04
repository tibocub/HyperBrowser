// Where an import's time goes: one big file dropped through hyper.files (engine/files.js), each phase timed from the
// progress events (copy → hash → announce → done), and the native hasher's own calls when it is loaded.
//   SWARMWIRE_NO_NATIVE=1 node perf/import-phases.mjs [--mb 1024] [--dir <a directory on a real disk>]
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import createTestnet from 'hyperdht/testnet.js'
import { start } from '../engine/index.js'
import { connect, pair } from '../engine/protocol.js'

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1] }
const MB = Number(arg('--mb', 1024))
const tmp = fs.mkdtempSync(path.join(arg('--dir', os.tmpdir()), 'hb-import-'))
const testnet = await createTestnet(3)

const native = createRequire(path.join(process.cwd(), 'node_modules', 'swarmfs', 'x.js'))('swarmwire-lib/lib/native.cjs')
const calls = []
if (native) { const h = native.hashGroups; native.hashGroups = async (...a) => { const t = performance.now(); const r = await h(...a); calls.push(performance.now() - t); return r } }

const SITE = path.join(tmp, 'site')
fs.mkdirSync(SITE)
fs.writeFileSync(path.join(SITE, 'site.json'), JSON.stringify({ title: 'Files', permissions: ['space', 'files'] }))
fs.writeFileSync(path.join(SITE, 'index.html'), 'files')

const [x, y] = pair()
start(x)
const t0 = { v: 0 }
const first = {}
const rpc = connect(y, { onEvent: (event, data) => {
  if (event !== 'event') return
  const p = data?.phase ?? data?.args?.[0]?.phase ?? JSON.stringify(data).match(/"phase":"(\w+)"/)?.[1]
  if (p && !(p in first)) first[p] = performance.now() - t0.v
} })
try {
  await rpc.request('init', { dir: path.join(tmp, 'a'), bootstrap: testnet.bootstrap, minFree: 0 })
  const { key } = await rpc.request('site.publish', { folder: SITE })
  await rpc.request('site.open', { key })
  await rpc.request('site.consent', { key, allow: true })
  await rpc.request('site.permit', { key, permission: 'files', allow: true })
  const f = (m, ...a) => rpc.request('site.call', { key, method: 'files.' + m, args: a })
  const s = await f('create', 'Perf')

  const src = path.join(tmp, 'big.bin')
  const fd = fs.openSync(src, 'w')
  const chunk = Buffer.alloc(1 << 20, 7)
  for (let i = 0; i < MB; i++) { chunk.writeUInt32LE(i, 0); fs.writeSync(fd, chunk) } // distinct blocks: not a sparse or deduplicable file
  fs.fsyncSync(fd); fs.closeSync(fd); await new Promise((r) => setTimeout(r, 3000)) // let the source's writeback finish: a user's file has been on disk a while
  await rpc.request('site.on', { key, event: 'files:progress' })

  t0.v = performance.now()
  await f('drop', s.key, s.key, [src])
  const total = performance.now() - t0.v
  const row = (n, ms) => console.log(n.padEnd(34), String(Math.round(ms)).padStart(7), 'ms', String(Math.round(MB / (ms / 1000))).padStart(6), 'MiB/s')
  console.log(`native hasher: ${native ? 'loaded' : 'NOT loaded (JS)'}, ${MB} MiB`)
  console.log('first progress event per phase (ms after drop):', JSON.stringify(Object.fromEntries(Object.entries(first).map(([k, v]) => [k, Math.round(v)]))))
  row('files.drop, total', total)
  if (calls.length) { console.log(`native hashGroups calls: ${calls.length}`); calls.forEach((c, i) => row(`  call ${i + 1}`, c)) }
} finally {
  await rpc.request('close').catch(() => {})
  await testnet.destroy()
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10 })
}
process.exit(0)
