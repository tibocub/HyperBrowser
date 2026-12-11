// node android/test/filespeer.mjs <folder> [minutes]
// A PC device with a throwaway space holding the files of <folder>, to join from the phone with the printed code
// (Files app → join with a code): tests streaming and downloading between two real devices.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { start } from '../../engine/index.js'
import { connect, pair } from '../../engine/protocol.js'

const [folder, minutes = '60'] = process.argv.slice(2)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-peer-'))
const site = path.join(dir, 'site')
fs.mkdirSync(site)
fs.writeFileSync(path.join(site, 'index.html'), '<title>t</title>')
fs.writeFileSync(path.join(site, 'site.json'), JSON.stringify({ title: 'Files', permissions: ['space', 'files'] }))
const [a, b] = pair()
start(a)
const rpc = connect(b, { onEvent () {} })
await rpc.request('init', { dir, projects: path.join(dir, 'projects'), deviceName: 'pc-peer' })
const { key } = await rpc.request('site.publish', { folder: site })
await rpc.request('site.open', { key })
await rpc.request('site.consent', { key, allow: true })
await rpc.request('site.permit', { key, permission: 'files', allow: true })
const f = (method, ...args) => rpc.request('site.call', { key, method: 'files.' + method, args })
const space = await f('create', 'PcMedia')
await f('drop', space.key, space.key, fs.readdirSync(folder).map((n) => path.resolve(folder, n)))
console.log('CODE ' + await f('invite', space.key, { role: 'editor', uses: 1 }))
await new Promise((r) => setTimeout(r, Number(minutes) * 60000))
await rpc.request('close').catch(() => {})
fs.rmSync(dir, { recursive: true, force: true })
process.exit(0)
