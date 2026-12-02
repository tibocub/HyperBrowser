// The mock adapter: the whole of lib/api.js's contract in memory, with what a real swarm does to a UI: latency,
// fetch progress and cancel, holders that are offline, a space nobody is online for, `complete: false`, conflict
// copies, paused links, errors, and one folder of 10 000 entries. Its data is made up.

import { ApiError, PAGE, nameError, compareNames } from './logic.js'

/**
 * @typedef {import('./api.js').Api} Api
 * @typedef {import('./logic.js').Entry} Entry
 * @typedef {import('./logic.js').Holder} Holder
 * @typedef {import('./api.js').Role} Role
 * @typedef {import('./api.js').Member} Member
 * @typedef {import('./api.js').Link} Link
 * @typedef {{ latency?: number, fetchMs?: number, importMs?: number, big?: number, events?: boolean, now?: number }} MockOptions
 *   latency: ms per call (0: none); fetchMs: a whole fetch; importMs: one imported file's copy and hash (default fetchMs); big: entries in the big folder; events: the scripted live events
 */

const ME = { identity: 'me', name: 'You' }
const PEOPLE = [
  { identity: 'elena', name: 'Elena Park', device: 'MacBook', online: true },
  { identity: 'milo', name: 'Milo Klein', device: 'Phone', online: false },
  { identity: 'june', name: 'June Okafor', device: 'Laptop', online: false }
]
const HOME = '~/HyperFiles/'

/** @param {number} seed */
function rng (seed) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** @param {MockOptions} [opts] @returns {Api} */
export function createMock (opts = {}) {
  const { latency = 120, fetchMs = 3000, big = 10000, events = true, importMs = fetchMs } = opts
  const NOW = opts.now ?? Date.now()
  const MIN = 60000
  const HOUR = 3600000
  const DAY = 86400000
  const rand = rng(7)
  let counter = 0
  /** @type {Map<string, Array<(e: any) => void>>} */
  const listeners = new Map()
  /** @param {string} event @param {unknown} payload */
  const emit = (event, payload) => { for (const fn of listeners.get(event) ?? []) fn(payload) }
  /** @type {import('./api.js').Bandwidth} */
  const meter = { up: 0, down: 0, upRate: 0, downRate: 0, limit: 500000 }
  const tick = () => (latency ? new Promise((r) => setTimeout(r, latency * (0.5 + rand()))) : Promise.resolve())

  /** @typedef {{ key: string, name: string, role: Role, state: 'ok' | 'offline', members: Member[], invites: Map<string, { role: Role }>, entries: Map<string, Entry>, kids: Map<string, Entry[]>, lazy: Map<string, () => void>, incomplete: Set<string>, bin: Array<Entry & { from: string, binned: number, by: { identity: string, name: string } }> }} Sp */
  /** @type {Sp[]} */
  const sps = []
  /** @type {Link[]} */
  let links = []
  /** @type {Map<string, string>} */
  const ignores = new Map()
  let deviceName = 'Laptop'
  /** @type {Map<string, 'browse' | 'rare' | 'mirror'>} */
  const modes = new Map()
  /** @type {Map<string, number>} a space's cap, or the device's under '' */
  const caps = new Map()
  /** @type {Set<string>} */
  const pins = new Set()
  let minFree = 5e9
  let showHoldings = true
  /** @type {Array<{ id: string, name: string, current: boolean, online: boolean }>} */
  const devices = [{ id: 'd1', name: 'Laptop', current: true, online: true }, { id: 'd2', name: 'Phone', online: true, current: false }, { id: 'd3', name: 'Desktop', online: false, current: false }]
  const trash = [
    { folder: 'Aurora', path: 'Aurora/old-cover.png', size: 2400000, trashed: NOW - 2 * DAY },
    { folder: 'Aurora', path: 'Roadmap Q4.pdf', size: 5200000, trashed: NOW - 5 * DAY },
    { folder: 'Notes', path: 'scratch.txt', size: 3000, trashed: NOW - 9 * DAY }
  ]

  /** @param {string} key */
  const sp = (key) => {
    const s = sps.find((x) => x.key === key)
    if (!s) throw new ApiError('NOT_FOUND', 'No such space')
    return s
  }
  /** @param {Sp} s */
  const canWrite = (s) => { if (s.role === 'reader') throw new ApiError('NOT_ALLOWED', 'You can read this space but not change it.') }
  /** @param {Sp} s */
  const canManage = (s) => { if (s.role !== 'owner' && s.role !== 'admin') throw new ApiError('NOT_ALLOWED', 'Only the space\'s owner and admins manage who is in it.') }

  /** Holders for a made-up file: sometimes here, sometimes only at devices that are offline. @param {string} name @param {number} [bias] 0..1: how likely it is held here */
  function holdersFor (name, bias = 0.4) {
    /** @type {Holder[]} */
    const h = []
    if (rand() < bias) h.push({ device: 'd1', identity: 'me', name: 'Laptop', online: true, path: HOME + name })
    else if (rand() < 0.3) h.push({ device: 'd2', identity: 'me', name: 'Phone', online: true })
    for (const p of PEOPLE) if (rand() < 0.35) h.push({ device: p.identity + '-d', identity: p.identity, name: p.device, online: p.online })
    return h
  }

  /** @param {Sp} s @param {string} parent @param {'folder' | 'file'} kind @param {string} name @param {Partial<Entry>} [o] */
  function add (s, parent, kind, name, o = {}) {
    const e = { id: `${s.key}:${++counter}`, kind, name, parent, size: kind === 'file' ? 1000 + Math.floor(rand() * 5e6) : null, mtime: kind === 'file' ? NOW - Math.floor(rand() * 20 * DAY) : null, by: ME, holders: [], ...o }
    if (kind === 'file' && !o.holders) e.holders = holdersFor(name)
    s.entries.set(e.id, e)
    const list = s.kids.get(parent) ?? []
    list.push(e)
    // sorting each insert would make the 10 000-entry folder quadratic; made in order, it is already sorted
    if (list.length > 1 && byName(list[list.length - 2], e) > 0) list.sort(byName)
    s.kids.set(parent, list)
    return e
  }
  /** @param {Entry} a @param {Entry} b */
  const byName = (a, b) => (a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : compareNames(a.name, b.name))

  /** @param {string} key @param {string} name @param {Role} role @param {Member[]} members @param {'ok' | 'offline'} [state] */
  function space (key, name, role, members, state = 'ok') {
    /** @type {Sp} */
    const s = { key, name, role, state, members, invites: new Map(), entries: new Map(), kids: new Map(), lazy: new Map(), incomplete: new Set(), bin: [] }
    sps.push(s)
    return s
  }
  /** @param {Array<[string, Role, boolean, number]>} rows @param {Role} mine */
  const crew = (rows, mine) => [{ identity: 'me', name: 'You', role: mine, you: true, online: true, devices: 2 },
    ...rows.map(([id, role, online, devices], i) => ({ identity: id, name: PEOPLE.find((p) => p.identity === id)?.name ?? id, role, you: false, online, devices, seen: online ? undefined : NOW - (i + 1) * 8 * MIN * (i + 1) }))]

  // Studio: the everyday space. Aurora has the interesting files, Research is incomplete.
  const st = space('studio', 'Studio', 'owner', crew([['elena', 'admin', true, 1], ['milo', 'editor', false, 1], ['june', 'trusted', false, 1]], 'owner'))
  const brand = add(st, 'studio', 'folder', 'Brand')
  add(st, brand.id, 'folder', 'Identity'); add(st, brand.id, 'folder', 'Guidelines')
  const projects = add(st, 'studio', 'folder', 'Projects')
  const aurora = add(st, projects.id, 'folder', 'Aurora')
  add(st, projects.id, 'folder', 'Bramble'); add(st, projects.id, 'folder', 'Northstar')
  const research = add(st, 'studio', 'folder', 'Research')
  st.incomplete.add(research.id)
  add(st, 'studio', 'folder', 'Shared with me')
  add(st, 'studio', 'file', 'Welcome.md', { size: 2100, holders: [{ device: 'd1', identity: 'me', name: 'Laptop', online: true, path: HOME + 'Welcome.md' }] })
  const refs = add(st, aurora.id, 'folder', 'References', { mtime: NOW - 40 * MIN })
  for (let i = 1; i <= 18; i++) add(st, refs.id, 'file', `reference-${String(i).padStart(2, '0')}.jpg`)
  const launch = add(st, aurora.id, 'folder', 'Launch assets', { mtime: NOW - DAY })
  for (const n of ['banner.png', 'logo.svg', 'press-kit.zip']) add(st, launch.id, 'file', n)
  const elena = { identity: 'elena', name: 'Elena Park' }
  /** @param {string} device @param {string} who @param {string} name @param {boolean} on @returns {Holder} */
  const held = (device, who, name, on) => ({ device, identity: who, name, online: on })
  const here = (/** @type {string} */ name) => /** @type {Holder} */ ({ device: 'd1', identity: 'me', name: 'Laptop', online: true, path: HOME + name })
  add(st, aurora.id, 'file', 'Aurora overview.fig', { size: 24.8e6, mtime: NOW - 12 * MIN, by: elena, holders: [held('elena-d', 'elena', 'MacBook', true)] })
  add(st, aurora.id, 'file', 'Roadmap Q4.pdf', { size: 5.2e6, mtime: NOW - 3 * HOUR, holders: [here('Roadmap Q4.pdf'), held('elena-d', 'elena', 'MacBook', true)] })
  add(st, aurora.id, 'file', 'Roadmap Q4 (Elena\'s copy).pdf', { size: 5.1e6, mtime: NOW - 3 * HOUR, by: elena, holders: [held('elena-d', 'elena', 'MacBook', true)] })
  const video = add(st, aurora.id, 'file', 'Prototype walkthrough.mp4', { size: 186e6, mtime: NOW - 2 * DAY, holders: [held('d2', 'me', 'Phone', true)] })
  add(st, aurora.id, 'file', 'Research notes.md', { size: 36e3, mtime: NOW - 40 * DAY, holders: [here('Research notes.md'), held('elena-d', 'elena', 'MacBook', true)] })
  add(st, aurora.id, 'file', 'Site photos 2019.zip', { size: 410e6, mtime: NOW - 400 * DAY, by: { identity: 'june', name: 'June Okafor' }, holders: [held('june-d', 'june', 'Laptop', false)] })
  for (const n of ['Interviews.md', 'Survey results.csv', 'Competitors.pdf']) add(st, research.id, 'file', n)

  // Family vault: I may only read, and most bytes sit on devices that are asleep.
  const fam = space('family', 'Family vault', 'reader', crew([['elena', 'owner', true, 2], ['milo', 'editor', false, 1], ['june', 'editor', false, 1]], 'reader'))
  const photos = add(fam, 'family', 'folder', 'Photos')
  add(fam, 'family', 'folder', 'Documents')
  add(fam, 'family', 'file', 'Recipes.pdf', { size: 1.2e6, holders: [held('elena-d', 'elena', 'MacBook', true)] })
  for (let i = 1; i <= 40; i++) add(fam, photos.id, 'file', `IMG_${4000 + i}.jpg`, { holders: holdersFor('x', 0.05) })

  // Field archive: a folder of 10 000, made when it is first listed.
  const arc = space('archive', 'Field archive', 'admin', crew([['elena', 'owner', true, 1], ['milo', 'trusted', false, 1], ['june', 'editor', false, 1]], 'admin'))
  const raw = add(arc, 'archive', 'folder', 'Raw')
  add(arc, 'archive', 'folder', 'Reports'); add(arc, 'archive', 'folder', 'Maps')
  arc.lazy.set(raw.id, () => { for (let i = 1; i <= big; i++) add(arc, raw.id, 'file', `sample-${String(i).padStart(5, '0')}.csv`, { size: 1000 + Math.floor(rand() * 9e5), holders: holdersFor('x', 0.3), mtime: NOW - Math.floor(rand() * 300 * DAY) }) })

  space('scratch', 'Scratch', 'owner', crew([], 'owner'))
  space('old', 'Old team', 'editor', crew([['june', 'owner', false, 1]], 'editor'), 'offline')

  links = [
    { path: '~/Studio', space: 'studio', folder: 'studio', paused: null },
    { path: '~/Aurora', space: 'studio', folder: aurora.id, paused: 'mass-delete', count: 214 },
    { path: 'E:/Family', space: 'family', folder: 'family', paused: 'missing' }
  ]
  ignores.set('~/Studio', '# not synced\nnode_modules/\n*.tmp\n')

  /** @param {Sp} s @param {string} parent */
  function kidsOf (s, parent) {
    const lazy = s.lazy.get(parent)
    if (lazy) { s.lazy.delete(parent); lazy() }
    return s.kids.get(parent) ?? []
  }
  /** @param {Sp} s @param {string} id */
  const entry = (s, id) => {
    const e = s.entries.get(id)
    if (!e) throw new ApiError('NOT_FOUND')
    return e
  }
  /** @param {Entry} e @returns {Entry} */
  const copy = (e) => ({ ...e, holders: e.holders.map((h) => ({ ...h })) })
  /** @param {Sp} s */
  const live = (s) => { if (s.state === 'offline') throw new ApiError('NOT_AVAILABLE', 'Everyone who holds this space is offline.') }
  /** @param {Entry} e */
  const onDevice = (e) => e.holders.some((h) => h.path)

  /** @type {Map<string, { stop: () => void }>} */
  const fetching = new Map()
  /** @param {Sp} s @param {Entry} e @param {{ aborted: boolean } | undefined} signal @param {number} ms @returns {Promise<{ path: string }>} */
  function fetchFile (s, e, signal, ms) {
    return new Promise((resolve, reject) => {
      const size = e.size ?? 0
      let n = 0
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer
      const steps = 12
      const finish = (/** @type {ApiError} */ err) => { clearTimeout(timer); fetching.delete(e.id); emit('sync', { action: 'cancelled', space: s.key, id: e.id, path: e.name }); reject(err) }
      fetching.set(e.id, { stop: () => finish(new ApiError('CANCELLED')) })
      emit('progress', { space: s.key, id: e.id, path: e.name, done: 0, size })
      const step = () => {
        if (signal?.aborted) return finish(new ApiError('CANCELLED'))
        n++
        emit('progress', { space: s.key, id: e.id, path: e.name, done: Math.round(size * n / steps), size })
        if (n < steps) { timer = setTimeout(step, ms / steps); return }
        fetching.delete(e.id)
        e.holders.unshift(here(e.name))
        emit('sync', { action: 'fetched', space: s.key, id: e.id, path: e.name })
        emit('change', { space: s.key })
        resolve({ path: HOME + e.name })
      }
      timer = setTimeout(step, ms / steps)
    })
  }

  /** @param {Sp} s @param {string} id @param {string} stop */
  const under = (s, id, stop) => { for (let at = s.entries.get(id); at; at = s.entries.get(at.parent)) if (at.id === stop) return true; return false }

  /** @param {Sp} [s] */
  const asSpace = (s = sps[0]) => ({ key: s.key, name: s.name, role: s.role, members: s.members.length, online: s.members.filter((m) => m.online).length, state: s.state })

  /** @type {Api} */
  const api = {
    async spaces () { await tick(); return sps.map((s) => asSpace(s)) },
    async create (name) {
      await tick()
      if (nameError(name)) throw new ApiError('INVALID_NAME')
      const s = space(name.toLowerCase().replace(/\W+/g, '-') + '-' + ++counter, name.trim(), 'owner', crew([], 'owner'))
      emit('spaces', {})
      return asSpace(s)
    },
    async join (code) {
      await tick()
      if (code.includes('expired')) throw new ApiError('INVITE_EXPIRED')
      if (!/^sf-/.test(code)) throw new ApiError('INVITE_INVALID')
      const s = space('joined-' + ++counter, 'Joined space', 'editor', crew([['elena', 'owner', true, 1]], 'editor'))
      add(s, s.key, 'file', 'Hello.txt', { size: 300, by: elena })
      emit('spaces', {})
      return asSpace(s)
    },
    async leave (key) { await tick(); sps.splice(sps.indexOf(sp(key)), 1); links = links.filter((l) => l.space !== key); emit('spaces', {}) },

    async list (space, folder, { after, limit = PAGE } = {}) {
      await tick()
      const s = sp(space)
      live(s)
      const all = kidsOf(s, folder)
      const start = after ? all.findIndex((e) => e.id === after) + 1 : 0
      return { items: all.slice(start, start + limit).map(copy), complete: !s.incomplete.has(folder) }
    },
    async get (space, id) { await tick(); return copy(entry(sp(space), id)) },
    async mkdir (space, parent, name) {
      await tick()
      const s = sp(space)
      canWrite(s)
      if (nameError(name)) throw new ApiError('INVALID_NAME')
      if (kidsOf(s, parent).some((e) => e.name === name.trim())) throw new ApiError('EXISTS')
      const e = add(s, parent, 'folder', name.trim())
      emit('change', { space })
      return copy(e)
    },
    async rename (space, id, name) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const e = entry(s, id)
      if (nameError(name)) throw new ApiError('INVALID_NAME')
      if (kidsOf(s, e.parent).some((x) => x.id !== id && x.name === name.trim())) throw new ApiError('EXISTS')
      e.name = name.trim()
      s.kids.get(e.parent)?.sort(byName)
      emit('change', { space })
      return copy(e)
    },
    async move (space, id, folder) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const e = entry(s, id)
      if (e.kind === 'folder' && under(s, folder, id)) throw new ApiError('MOVE_INTO_SELF')
      if (kidsOf(s, folder).some((x) => x.name === e.name)) throw new ApiError('EXISTS')
      s.kids.set(e.parent, (s.kids.get(e.parent) ?? []).filter((x) => x.id !== id))
      e.parent = folder
      const list = kidsOf(s, folder)
      list.push(e)
      list.sort(byName)
      s.kids.set(folder, list)
      emit('change', { space })
      return copy(e)
    },
    async remove (space, id) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const e = entry(s, id)
      s.kids.set(e.parent, (s.kids.get(e.parent) ?? []).filter((x) => x.id !== id))
      s.entries.delete(id)
      if (s.members.length > 1) s.bin.unshift({ ...e, from: e.parent, binned: Date.now(), by: ME })
      emit('change', { space })
    },
    async bin (space) { await tick(); return sp(space).bin.map((e) => ({ ...copy(e), from: e.from, binned: e.binned, by: e.by })) },
    async restore (space, id) {
      await tick()
      const s = sp(space)
      const i = s.bin.findIndex((e) => e.id === id)
      if (i < 0) throw new ApiError('NOT_FOUND')
      const [b] = s.bin.splice(i, 1)
      const parent = s.entries.has(b.from) || b.from === s.key ? b.from : s.key
      const e = add(s, parent, b.kind, b.name, { size: b.size, mtime: b.mtime, by: b.by, holders: b.holders })
      emit('change', { space })
      return copy(e)
    },
    async emptyBin (space) { await tick(); const s = sp(space); canWrite(s); const removed = s.bin.length; s.bin.length = 0; return { removed, kept: 0 } },
    async trash () { await tick(); return trash.map((t) => ({ ...t })) },
    async emptyTrash () { await tick(); const r = { files: trash.length, bytes: trash.reduce((n, t) => n + t.size, 0) }; trash.length = 0; return r },

    async open (space, id) {
      await tick()
      const s = sp(space)
      live(s)
      const e = entry(s, id)
      const path = e.holders.find((h) => h.path)?.path
      if (path) return { path, opened: true }
      if (!e.holders.some((h) => h.online)) throw new ApiError('NOT_AVAILABLE')
      return { ...(await fetchFile(s, e, undefined, fetchMs)), opened: true }
    },
    async reveal (space, id) { await tick(); if (!onDevice(entry(sp(space), id))) throw new ApiError('NOT_AVAILABLE', 'Not on this device.') },
    // The folder dialog is the shell's: here the person always picks Downloads. shortcut: a fetched file also counts as held here.
    async download (space, ids) {
      await tick()
      const s = sp(space)
      live(s)
      /** @param {Entry} e @returns {Entry[]} */
      const files = (e) => (e.kind === 'folder' ? kidsOf(s, e.id).flatMap(files) : [e])
      const all = ids.flatMap((id) => files(entry(s, id)))
      if (all.some((e) => !onDevice(e) && !e.holders.some((h) => h.online))) throw new ApiError('NOT_AVAILABLE')
      for (const e of all) if (!onDevice(e)) await fetchFile(s, e, undefined, fetchMs)
      return { path: '~/Downloads', count: all.length }
    },
    async cancel (id) { fetching.get(id)?.stop() },
    async addFiles (space, folder) { return api.drop(space, folder, [{ name: 'Photo 01.jpg', size: 3.1e6 }, { name: 'Notes.txt', size: 4200 }].map((f) => /** @type {File} */ (/** @type {unknown} */ (f)))) },
    async addFolder (space, folder) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const d = add(s, folder, 'folder', 'Imported ' + ++counter)
      add(s, d.id, 'file', 'one.txt', { size: 900, holders: [here('one.txt')] })
      emit('change', { space })
      return [copy(d)]
    },
    async drop (space, folder, files) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const id = 'import-' + ++counter
      const size = files.reduce((n, f) => n + f.size, 0)
      let stopped = false
      if (importMs) fetching.set(id, { stop: () => { stopped = true } })
      let done = 0
      const tell = (/** @type {string} */ phase, /** @type {File | null} */ f, /** @type {number} */ at, /** @type {number} */ n) => emit('progress', { space, id, phase, path: f?.name ?? '', done: at, size: f?.size ?? 0, all: { done, size, files: n, count: files.length } })
      /** @type {Entry[]} */
      const out = []
      try {
        for (const f of files) {
          for (let i = 1; importMs && i <= 8; i++) {
            await new Promise((r) => setTimeout(r, importMs / 8))
            if (stopped) throw new ApiError('CANCELLED')
            done += f.size / 8
            tell('copy', f, f.size * i / 8, out.length)
          }
          if (importMs) { tell('hash', f, 0, out.length); await new Promise((r) => setTimeout(r, importMs / 4)) }
          const name = kidsOf(s, folder).some((x) => x.name === f.name) ? f.name.replace(/(\.[^.]*)?$/, ' 2$1') : f.name
          out.push(copy(add(s, folder, 'file', name, { size: f.size, mtime: Date.now(), holders: [here(name)] })))
        }
      } finally { fetching.delete(id); tell('done', null, 0, out.length); emit('change', { space }) }
      return out
    },

    async swarm (space) {
      await tick()
      const s = sp(space)
      const devs = s.members.reduce((n, m) => n + m.devices, 0)
      const files = [...s.entries.values()].filter((e) => e.kind === 'file')
      const ok = files.filter((e) => e.holders.some((h) => h.online || h.path)).length
      return { devices: devs, online: s.state === 'offline' ? 0 : s.members.filter((m) => m.online).reduce((n, m) => n + m.devices, 0), available: files.length ? Math.round(100 * ok / files.length) : 100 }
    },
    async recent (limit) {
      await tick()
      const all = sps.filter((s) => s.state === 'ok').flatMap((s) => [...s.entries.values()].filter((e) => e.kind === 'file' && e.mtime).map((e) => ({ space: s.key, spaceName: s.name, entry: copy(e) })))
      return all.sort((a, b) => /** @type {number} */ (b.entry.mtime) - /** @type {number} */ (a.entry.mtime)).slice(0, limit)
    },

    async members (space) { await tick(); return sp(space).members.map((m) => ({ ...m })) },
    async invite (space, { role }) {
      await tick()
      const s = sp(space)
      canManage(s)
      const code = 'sf-' + Math.floor(rand() * 1e9).toString(36) + '-' + Math.floor(rand() * 1e9).toString(36)
      s.invites.set(code, { role })
      return code
    },
    async chats () { await tick(); return [{ key: 'chat-ada', name: 'Ada', identity: 'ada' }, { key: 'chat-ben', name: 'Ben', identity: 'ben' }, { key: 'chat-climbing', name: 'Climbing group', identity: null }] },
    async sendInvite (chat, code) {
      await tick()
      if (!sps.some((s) => s.invites.has(code))) throw new ApiError('NOT_FOUND', 'not one of your invites')
      return true
    },
    async revokeInvite (space, code) { await tick(); sp(space).invites.delete(code) },
    async setRole (space, identity, role) {
      await tick()
      const s = sp(space)
      canManage(s)
      const m = s.members.find((x) => x.identity === identity)
      if (!m || m.role === 'owner') throw new ApiError('NOT_ALLOWED', 'The owner\'s role stays.')
      m.role = role
      emit('members', { space, joined: [], left: [] })
    },
    async removeMember (space, identity) {
      await tick()
      const s = sp(space)
      canManage(s)
      const m = s.members.find((x) => x.identity === identity)
      if (!m || m.role === 'owner') throw new ApiError('NOT_ALLOWED', 'The owner can\'t be removed.')
      s.members.splice(s.members.indexOf(m), 1)
      emit('members', { space, joined: [], left: [{ identity, name: m.name }] })
    },

    async links () { await tick(); return links.map((l) => ({ ...l })) },
    async link (space, folder) {
      await tick()
      const l = { path: HOME + sp(space).name, space, folder, paused: /** @type {null} */ (null) }
      links.push(l)
      emit('sync', { action: 'resumed', space, path: l.path })
      return { ...l }
    },
    async unlink (path) { await tick(); links = links.filter((l) => l.path !== path) },
    async confirm (path) {
      await tick()
      const l = links.find((x) => x.path === path)
      if (l?.paused !== 'mass-delete') throw new ApiError('NOT_FOUND')
      l.paused = null
      delete l.count
    },
    async ignore (path) { await tick(); return ignores.get(path) ?? '' },
    async setIgnore (path, text) { await tick(); ignores.set(path, text) },
    async settings () { await tick(); return { deviceName, minFree, showHoldings } },
    async setSettings (patch) {
      await tick()
      if (patch.deviceName !== undefined) { if (nameError(patch.deviceName)) throw new ApiError('INVALID_NAME'); deviceName = patch.deviceName.trim(); /** @type {{ name: string }} */ (devices[0]).name = deviceName }
      if (patch.minFree !== undefined) minFree = patch.minFree
      if (patch.showHoldings !== undefined) showHoldings = patch.showHoldings
      return { deviceName, minFree, showHoldings }
    },
    async devices () { await tick(); return devices.map((d) => ({ ...d })) },
    seed: {
      async status ({ files = false } = {}) {
        await tick()
        const used = (/** @type {number} */ pinned) => ({ pinned, requested: 0, helping: 0, cache: 0, total: pinned })
        const spaces = sps.map((s) => {
          const mine = [...s.entries.values()].filter((e) => pins.has(s.key + e.id))
          return { key: s.key, name: s.name, kind: /** @type {const} */ ('files'), mode: modes.get(s.key) ?? 'browse', cap: caps.get(s.key) ?? null, used: used(mine.reduce((n, e) => n + (e.size ?? 0), 0)), health: null, atRisk: [], atRiskCount: 0, queue: [],
            ...(files ? { files: mine.map((e) => ({ id: e.id, name: e.name, path: e.name, size: e.size ?? 0, pinned: true, held: true, partial: false, seeders: null, priority: /** @type {const} */ ('normal') })) } : {}) }
        })
        return { cap: caps.get('') ?? null, limit: 1073741824, used: used(spaces.reduce((n, s) => n + s.used.total, 0)), paused: false, spaces }
      },
      async setMode (space, mode) { await tick(); sp(space); modes.set(space, mode); return true },
      async setCap (space, bytes) { await tick(); if (space !== null) sp(space); if (bytes === null) caps.delete(space ?? ''); else caps.set(space ?? '', bytes); return true },
      async setPriority (space, id) { await tick(); entry(sp(space), id); return true },
      async pin (space, id) { await tick(); entry(sp(space), id); pins.add(space + id); return true },
      async unpin (space, id) { await tick(); entry(sp(space), id); pins.delete(space + id); return true }
    },
    async storage () {
      await tick()
      const heldBytes = sps.reduce((n, s) => n + [...s.entries.values()].filter(onDevice).reduce((m, e) => m + (e.size ?? 0), 0), 0)
      return { free: 284e9, total: 500e9, held: heldBytes }
    },
    async bandwidth () { return { ...meter } },
    on (event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return () => { list.splice(list.indexOf(fn), 1) }
    }
  }

  if (events) {
    // what a swarm tells a person over the first seconds: something to put in the bell
    /** @type {Array<[number, string, unknown]>} */
    const script = [
      [700, 'sync', { action: 'conflict', space: 'studio', path: 'Roadmap Q4.pdf', to: 'Roadmap Q4 (Elena\'s copy).pdf' }],
      [1400, 'sync', { action: 'paused', space: 'studio', path: '~/Aurora', reason: 'mass-delete', count: 214 }],
      [2100, 'members', { space: 'studio', joined: [{ identity: 'june', name: 'June Okafor' }], left: [] }],
      [2800, 'sync', { action: 'low-space', free: 4.2e9, floor: 5e9 }],
      [3500, 'sync', { action: 'error', space: 'old', reason: 'Nobody who holds Old team is online.' }]
    ]
    for (const [at, event, payload] of script) setTimeout(() => emit(event, payload), at)
    // a swarm that moves bytes: the meter has something to draw
    setInterval(() => {
      meter.downRate = Math.round(rand() * 1.8e6 * (1 + Math.sin(Date.now() / 4000)))
      meter.upRate = Math.round(rand() * 500000)
      meter.down += meter.downRate / 2
      meter.up += meter.upRate / 2
      emit('bandwidth', { ...meter })
    }, 500)
    // a download that is already under way when the app opens
    setTimeout(() => { fetchFile(st, video, undefined, 30000).catch(() => {}) }, 1500)
  }
  return api
}
