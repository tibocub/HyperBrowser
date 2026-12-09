// The phone's shell, in the same Bare worklet as the engine: what shell/main.js and shell/frame.js do on desktop.
// Kotlin only shows views and dialogs; it speaks JSON lines over Bare.IPC.
/* global Bare */
import fs from 'fs'
import path from 'path'
import { start } from '../../engine/index.js'
import { connect, pair, toWire, fromWire } from '../../engine/protocol.js'
import { parseAddress, upsert, remove, move, shortKey, nameError } from '../../shell/model.js'
import { filesCall } from '../../shell/files-bridge.js'

const [filesDir, cacheDir, version, deviceName, bootstrap] = Bare.argv
const preset = JSON.parse(Bare.argv[5])
const KEY = /^[ybndrfg8ejkmcpqxot1uwisza345h769]{52}$/
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', wasm: 'application/wasm', woff: 'font/woff', woff2: 'font/woff2', mp3: 'audio/mpeg', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain', md: 'text/plain', pdf: 'application/pdf' }
const typeOf = (p) => TYPES[p.split('.').pop().toLowerCase()] || 'application/octet-stream'
const LATER = (what) => Object.assign(new Error((what || 'This') + ' is not on Android yet.'), { code: 'NOT_SUPPORTED' })

const out = (m) => Bare.IPC.write(JSON.stringify(m) + '\n')
const log = (line) => out({ t: 'log', line })

const serveDir = path.join(cacheDir, 'serve')
fs.rmSync(serveDir, { recursive: true, force: true })
fs.mkdirSync(serveDir, { recursive: true })

// ---- engine
const [near, far] = pair()
start(far)
const rpc = connect(near, { onEvent })
const ready = rpc.request('init', {
  dir: path.join(filesDir, 'engine'),
  projects: path.join(filesDir, 'projects'),
  deviceName,
  waitOnline: false, // ready now: what is held here opens at once, the swarm is joined meanwhile
  bootstrap: bootstrap ? bootstrap.split(',').map((b) => { const [host, port] = b.split(':'); return { host, port: Number(port) } }) : undefined
}).then(async (up) => {
  // friends' conversations are Chat's, as on desktop
  const chat = preset.find((p) => p.id === 'preset:chat')?.key
  if (chat) await rpc.request('apps.set', { chat })
  log('engine ready')
  return up
})
ready.catch((err) => log('engine init failed: ' + err.stack))

// ---- desktop and tabs (saved like shell.json)
const file = path.join(filesDir, 'shell.json')
let saved = null
try { saved = JSON.parse(fs.readFileSync(file, 'utf-8')) } catch {}
const data = {
  desktop: { icons: saved?.desktop?.icons || preset.reduce((all, p) => upsert(all, { ...p, id: p.key || p.id }), []) },
  settings: { theme: 'system', accent: '#1f4fd1', tray: false, qr: true, trayNoticed: true, circleNoticed: true, split: 0.55, ...saved?.settings }
}
function save () {
  fs.writeFileSync(file + '.tmp', JSON.stringify(data))
  fs.renameSync(file + '.tmp', file)
}

const tabs = [{ id: 0, key: null, title: 'Desktop', status: 'ready' }]
let current = 0
let nextId = 1
let bars = 0
let cover = false
let update = null
let identity = null
let notes = { items: [], unread: { total: 0, byApp: {}, byPlace: {} }, apps: [] }
ready.then((up) => { identity = up?.identity || null; push(); refresh() }).catch(() => {})

const tabOf = (id) => tabs.find((t) => t.id === id)
const iconOf = (key) => data.desktop.icons.find((i) => i.key === key)

function snapshot () {
  return {
    current,
    tabs: tabs.map((t) => ({ id: t.id, key: t.key, name: t.name || null, short: t.key ? shortKey(t.key) : '', title: t.title, icon: t.icon || null, status: t.status, error: t.error || null, canBack: !!t.canBack, canForward: !!t.canForward, loading: !!t.loading, state: t.state || null, held: null, kind: t.key ? iconOf(t.key)?.kind || null : null })),
    desktop: data.desktop,
    settings: data.settings,
    notes,
    identity,
    identities: [{ id: 'main', name: 'Main', current: true, anonymous: false }],
    i2p: null,
    note: null,
    joined: null,
    version,
    update: update?.version || null,
    open: tabs.length - 1,
    ready: !!tabOf(current)?.view,
    maximized: false
  }
}
// what the current tab's page says it shows is read (the engine checks the app owns the place)
async function looked () {
  const t = tabOf(current)
  if (!t?.viewed || !t.key) return
  if (await rpc.request('notify.read', { place: t.viewed, app: t.key }).then(() => true, () => false)) return refresh()
}

async function refresh () {
  const s = await rpc.request('notify.state').catch(() => null)
  if (s) { notes = s; push() }
}
const push = () => out({ t: 'state', state: snapshot() })
const layout = () => out({ t: 'layout', current, bars, cover })

function select (id) {
  if (!tabOf(id)) return
  current = id
  layout()
  push()
  looked()
}

function closeTab (id) {
  const i = tabs.findIndex((t) => t.id === id)
  if (i < 1) return
  const [t] = tabs.splice(i, 1)
  if (t.view) out({ t: 'view', cmd: 'close', tab: t.id })
  stopAll(t.id)
  if (t.key && !tabs.some((x) => x.key === t.key)) {
    rpc.request('site.close', { key: t.key }).catch(() => {})
    sites.delete(t.key)
  }
  if (current === id) current = tabs[i - 1].id
  layout()
  push()
}

/** @type {Map<string, { manifest: any, dynamic: boolean }>} */
const sites = new Map()

async function openKey (key, query = '', name = null) {
  const known = tabs.find((t) => t.key === key)
  if (known) {
    if (known.status === 'error') closeTab(known.id)
    else return select(known.id)
  }
  const tab = { id: nextId++, key, name, title: name || shortKey(key), status: 'opening' }
  tabs.push(tab)
  select(tab.id)
  try {
    await ready
    const site = await rpc.request('site.open', { key })
    if (!tabOf(tab.id)) return rpc.request('site.close', { key: site.key }).catch(() => {})
    Object.assign(tab, { key: site.key, title: site.manifest.title, status: 'ready', view: true })
    sites.set(site.key, site)
    if (site.notify === 'ask') ask(site.key, 'notifications')
    if (site.manifest.icon) {
      rpc.request('site.read', { key: site.key, path: site.manifest.icon }).then((r) => {
        tab.icon = 'data:' + typeOf(r.path) + ';base64,' + r.bytes.toString('base64')
        const icon = iconOf(site.key)
        if (icon) { data.desktop.icons = upsert(data.desktop.icons, { id: icon.id, icon: tab.icon }); save() }
        push()
      }, () => {})
    }
    if (site.instance) query = '?instance=' + site.instance + (query.startsWith('#') ? query : '') // a conversation, not the app's list
    out({ t: 'view', cmd: 'create', tab: tab.id, key: site.key, dynamic: site.dynamic, query })
    layout()
  } catch (err) {
    Object.assign(tab, { status: 'error', error: (err.code === 'NOT_AVAILABLE' ? 'Nobody serving this site is online.' : err.message) + ' (' + (err.code || 'ERROR') + ')' })
    log('open ' + key.slice(0, 8) + ': ' + err.code + ' ' + err.message)
  }
  push()
}

async function openAddress (input) {
  const a = parseAddress(input)
  if (a.error) throw new Error(a.error)
  if (a.key) openKey(a.key)
  else {
    await ready
    const found = await rpc.request('names.resolve', { name: a.name }).catch((err) => { throw new Error(nameError(err)) })
    openKey(found.key, '', a.name)
  }
  return true
}

async function ui (op, a) {
  const tab = tabOf(current)
  switch (op) {
    case 'hello': return snapshot()
    case 'bars': bars = a.height; return layout()
    case 'cover': cover = !!a.full; layout(); return push() // the bell's list is drawn from a state, only while open
    case 'open': return openAddress(a.input)
    case 'select': return select(a.id)
    case 'close': return closeTab(a.id)
    case 'back': case 'forward': case 'reload': return out({ t: 'view', cmd: op, tab: current })
    case 'bookmark': {
      if (!tab?.key) return false
      const icon = iconOf(tab.key)
      data.desktop.icons = icon ? remove(data.desktop.icons, icon.id) : upsert(data.desktop.icons, { id: tab.key, key: tab.key, title: tab.title, icon: tab.icon || null, kind: 'bookmark' })
      save()
      return push()
    }
    case 'icon.open': {
      const icon = data.desktop.icons.find((i) => i.id === a.id)
      if (!icon?.key) throw new Error('Not published yet.')
      openKey(icon.key)
      return true
    }
    case 'icon.move': data.desktop.icons = move(data.desktop.icons, a.id, a.col, a.row); save(); return push()
    case 'icon.remove': data.desktop.icons = remove(data.desktop.icons, a.id); save(); return push()
    case 'settings':
      if (['system', 'light', 'dark'].includes(a.theme)) data.settings.theme = a.theme
      if (['#1f4fd1', '#c2410c', '#0b7a52'].includes(a.accent)) data.settings.accent = a.accent
      save()
      return push()
    case 'restart': if (update) out({ t: 'install', file: update.file }); return true
    case 'notify.open': {
      const x = notes.items.find((i) => i.id === a.id)
      if (!x) throw new Error('no such notification')
      const contacts = preset.find((p) => p.id === 'preset:contacts')?.key
      if (x.app === 'contacts') { if (contacts) openKey(contacts, '?person=' + x.author) } else {
        openKey(x.place, x.open || '')
        rpc.request('notify.read', { place: x.place }).then(refresh, () => {})
      }
      return true
    }
    case 'notify.set':
      await rpc.request('notify.set', { app: a.app, allow: a.allow, hide: a.hide, place: a.place, mute: a.mute })
      await refresh()
      return true
    case 'folders.list': return []
    case 'i2p.settings': return null
  }
  throw LATER()
}

// ---- site calls (shell/main.js's bridge)
const subscribers = new Map() // engine subscription id -> tab
const early = new Map()
const pages = new Map() // tab -> how many pages it has loaded
const asking = new Map()
const questions = new Map()
let nextQuestion = 1

function onEvent (event, d) {
  if (event === 'notify') return looked().then(refresh) // what is on screen is read before it is counted
  if (event === 'engine.error') return log('engine error ' + d.code + ' ' + d.method + ': ' + d.message)
  if (event !== 'live' && event !== 'event') return
  const tab = subscribers.get(d.id)
  const payload = event === 'live' ? { items: d.items, complete: d.complete } : d.data
  if (tab === undefined) early.set(d.id, [...(early.get(d.id) || []), payload])
  else out({ t: 'event', tab, id: d.id, data: toWire(payload) })
}

async function unsubscribe (id) {
  subscribers.delete(id)
  await rpc.request('site.off', { id }).catch(() => {})
  early.delete(id)
  return true
}

function stopAll (tab) {
  for (const [id, x] of subscribers) if (x === tab) unsubscribe(id)
  return true
}

function dialog (title, detail, yes = 'Allow', no = 'Refuse') {
  const id = nextQuestion++
  out({ t: 'ask', id, title, detail, yes, no })
  return new Promise((resolve) => questions.set(id, resolve))
}

const QUESTIONS = {
  identity: ['use your identity', 'It will read and write in its own space as you.'],
  contacts: ['see and manage your contacts', 'It will list your friends and requests, accept or remove them, and send requests.'],
  files: ['see and change the files of your spaces', 'It will list your files spaces, open files and manage who is in them.'],
  notifications: ['notify you', 'Hyperscape watches what it says (new messages, mentions) and counts it next to the address bar.'],
  projects: ['edit and publish your projects', 'It will read and change the files of your projects and publish their sites.']
}

const declares = (m) => m.permissions.includes('notifications') && !!m.notifications?.length

function ask (key, permission) {
  const id = key + ' ' + permission
  if (!asking.has(id)) {
    const [what, detail] = QUESTIONS[permission]
    asking.set(id, dialog(`Let "${sites.get(key).manifest.title}" ${what}?`, detail)
      .then(async (allow) => {
        if (permission !== 'identity') return rpc.request('site.permit', { key, permission, allow })
        await rpc.request('site.consent', { key, allow })
        if (allow && declares(sites.get(key).manifest)) ask(key, 'notifications')
      })
      .finally(() => asking.delete(id)))
  }
  return asking.get(id)
}

async function bridge (tab, key, msg) {
  if (msg.op === 'page') {
    pages.set(tab, (pages.get(tab) || 0) + 1)
    return stopAll(tab)
  }
  const page = pages.get(tab)
  if (msg.op === 'viewing') { const t = tabOf(tab); if (t) t.viewed = msg.instance ?? null; looked(); return true }
  if (msg.op === 'off') return subscribers.get(msg.id) === tab ? unsubscribe(msg.id) : false
  const method = { call: 'site.call', live: 'site.live', on: 'site.on' }[msg.op]
  if (!method) throw Object.assign(new Error('unknown call'), { code: 'UNKNOWN_METHOD' })
  const params = { key, sub: msg.sub ?? null, instance: msg.instance ?? null, method: msg.method, args: msg.args, chain: msg.chain, opts: msg.opts, event: msg.event }
  const name = String(msg.method || '')
  if (name === 'projects.openFolder' || name === 'files.drop') throw LATER('Folders')
  if (name === 'projects.closePreview') return false
  const filing = name.startsWith('files.')
  const permission = name.startsWith('projects.') || msg.event === 'projects' ? 'projects' : filing || String(msg.event || '').startsWith('files:') ? 'files' : 'contacts'
  const send = async (p) => {
    for (let tries = 0; ; tries++) {
      try {
        return await rpc.request(method, p)
      } catch (err) {
        // the identity first, then the contacts, projects or files
        if (tries === 2 || (err.code !== 'NEEDS_CONSENT' && err.code !== 'NEEDS_PERMISSION')) throw err
        await ask(key, err.code === 'NEEDS_CONSENT' ? 'identity' : permission)
      }
    }
  }
  const result = msg.op === 'call' && filing
    // the same guard as desktop: a path never comes from the page
    ? await filesCall(name.slice('files.'.length), msg.args, {
      call: (m, args) => send({ ...params, method: 'files.' + m, args }),
      ask: () => send({ ...params, method: 'files.cancel', args: [''] }),
      pickFiles: () => Promise.reject(LATER('Adding files')),
      pickFolder: () => Promise.reject(LATER('Folders')),
      openPath: async () => 'not on Android yet',
      showItemInFolder: () => {},
      grantStream: () => null,
      grant: () => null
    })
    : await send(params)
  if (msg.op === 'live' || msg.op === 'on') {
    if (!tabOf(tab) || pages.get(tab) !== page) { unsubscribe(result.id); return result }
    subscribers.set(result.id, tab)
    for (const d of early.get(result.id) || []) out({ t: 'event', tab, id: result.id, data: toWire(d) })
    early.delete(result.id)
  }
  return result
}

async function siteCall (tabId, channel, msg) {
  const tab = tabOf(tabId)
  if (!tab?.view) throw Object.assign(new Error('not a site'), { code: 'NOT_ALLOWED' })
  if (channel === 'site') return bridge(tab.id, tab.key, msg)
  if (channel === 'apps' && msg.op === 'installed') return iconOf(msg.key)?.kind === 'installed'
  if (channel === 'apps' && msg.op === 'open') {
    if (!msg.activated || !KEY.test(msg.key)) return false
    openKey(msg.key)
    return true
  }
  throw LATER()
}

// A site's file, handed to the WebView as a file in the cache: no bytes through the pipe.
async function serve (id, key, p) {
  try {
    const r = await rpc.request('site.read', { key, path: p })
    const name = path.join(serveDir, String(id))
    fs.writeFileSync(name, r.bytes)
    out({ t: 'served', id, status: 200, type: typeOf(r.path), file: name })
  } catch (err) {
    out({ t: 'served', id, status: err.code === 'NOT_FOUND' || err.code === 'INVALID_KEY' ? 404 : err.code === 'NOT_AVAILABLE' ? 503 : 500 })
  }
}

// ---- Kotlin's messages
const reply = (id, promise) => promise.then(
  (result) => out({ t: 'reply', id, result: toWire(result ?? null) }),
  (err) => out({ t: 'reply', id, error: { code: err.code || 'ERROR', message: err.message, folder: err.folder } }))

function heard (m) {
  if (m.t === 'ui') return reply(m.id, ui(m.op, m.args || {}))
  if (m.t === 'site') return reply(m.id, siteCall(m.tab, m.channel, fromWire(m.msg)))
  if (m.t === 'serve') return serve(m.id, m.key, m.path)
  if (m.t === 'answer') { questions.get(m.id)?.(m.yes === true); return questions.delete(m.id) }
  if (m.t === 'nav') { const t = tabOf(m.tab); if (t) { Object.assign(t, { canBack: m.canBack, canForward: m.canForward, loading: m.loading }); push() } return }
  if (m.t === 'update') { update = { version: m.version, file: m.file }; return push() }
  if (m.t === 'desktop') return select(0)
}

let rest = ''
Bare.IPC.setEncoding('utf-8')
Bare.IPC.on('data', (d) => {
  const lines = (rest + d).split('\n')
  rest = lines.pop()
  for (const line of lines) heard(JSON.parse(line))
})
