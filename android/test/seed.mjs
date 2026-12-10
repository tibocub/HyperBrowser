// node android/test/seed.mjs <site folder> [minutes]
// Publishes a site folder from this computer under a throwaway key and keeps seeding it, so the phone can open it
// (paste the key in its address bar) without the site being published for real.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { start } from '../../engine/index.js'
import { connect, pair } from '../../engine/protocol.js'

const [folder, minutes = '30'] = process.argv.slice(2)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-seed-'))
const [a, b] = pair()
start(a)
const rpc = connect(b, { onEvent () {} })
await rpc.request('init', { dir, projects: path.join(dir, 'projects'), deviceName: 'pc-seed' })
const { key } = await rpc.request('site.publish', { folder: path.resolve(folder) })
console.log('KEY ' + key)
await new Promise((r) => setTimeout(r, Number(minutes) * 60000))
await rpc.request('close').catch(() => {})
fs.rmSync(dir, { recursive: true, force: true })
process.exit(0)
