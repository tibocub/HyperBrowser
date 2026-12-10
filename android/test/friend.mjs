// node android/test/friend.mjs [minutes]
// The other end of a friend request: an engine on this computer, on the real network, set up like a second device
// (Chat as the conversations' app, findable). It prints its identity key: type it in the phone's Contacts app, then
// this says when the request arrives, and accepts it when --accept is given.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { start } from '../../engine/index.js'
import { connect, pair } from '../../engine/protocol.js'

const minutes = Number(process.argv[2]) || 10
const accept = process.argv.includes('--accept')
const preset = JSON.parse(fs.readFileSync(new URL('../../shell/preset.json', import.meta.url), 'utf-8'))
const chat = preset.find((p) => p.id === 'preset:chat').key
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-friend-'))
const [a, b] = pair()
start(a)
const rpc = connect(b, { onEvent: (event, data) => { if (event === 'contacts' || event === 'notify') console.log(new Date().toISOString().slice(11, 19), 'event', event, JSON.stringify(data).slice(0, 160)) } })
await rpc.request('init', { dir, projects: path.join(dir, 'projects'), deviceName: 'pc-friend-test' })
await rpc.request('apps.set', { chat })
await rpc.request('site.open', { key: chat })
await rpc.request('site.consent', { key: chat, allow: true })
await rpc.request('site.permit', { key: chat, permission: 'contacts', allow: true })
const call = (method, ...args) => rpc.request('site.call', { key: chat, method: 'contacts.' + method, args })
await call('setMe', { name: 'PCFriend', findable: true })
const me = await call('me')
console.log('IDENTITY ' + me.identity)
const seen = new Set()
for (const end = Date.now() + minutes * 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 3000))) {
  for (const c of await rpc.request('contacts.list')) {
    const id = c.identity + ' ' + c.state
    if (seen.has(id)) continue
    seen.add(id)
    console.log(new Date().toISOString().slice(11, 19), 'CONTACT', JSON.stringify(c).slice(0, 200))
    if (accept && c.state === 'incoming') await call('accept', c.identity).then(() => console.log('accepted'), (e) => console.log('accept failed', e.message))
  }
}
console.log('DONE ' + (seen.size ? 'seen ' + seen.size : 'nothing arrived'))
await rpc.request('close').catch(() => {})
fs.rmSync(dir, { recursive: true, force: true })
process.exit(0)
