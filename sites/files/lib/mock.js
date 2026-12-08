// The mock adapter: the whole of lib/api.js's contract in memory, with what a real swarm does to a UI: latency,
// fetch progress and cancel, holders that are offline, a space nobody is online for, `complete: false`, conflict
// copies, paused links, errors, and one folder of 10 000 entries. Its data is made up.

import { ApiError, PAGE, nameError, compareNames, fileKind, viewKind } from './logic.js'

/**
 * @typedef {import('./api.js').Api} Api
 * @typedef {import('./logic.js').Entry} Entry
 * @typedef {import('./logic.js').Holder} Holder
 * @typedef {import('./api.js').Role} Role
 * @typedef {import('./api.js').Member} Member
 * @typedef {import('./api.js').Link} Link
 * @typedef {import('./api.js').Change & { held: boolean }} Change a version; `held`: some online device has its bytes (the page never sees it)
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

/** A one-page PDF with the name on it, for the demo. @param {string} name */
function madePdf (name) {
  const nl = String.fromCharCode(10) // no escapes: the file is easier to patch
  const text = [...name].map((c) => (c >= ' ' && c <= '~' && !'()' .includes(c) && c !== String.fromCharCode(92) ? c : '?')).join('')
  const stream = `BT /F1 24 Tf 40 150 Td (${text}) Tj ET`
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    ['<< /Length ' + stream.length + ' >>', 'stream', stream, 'endstream'].join(nl), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let pdf = '%PDF-1.4' + nl
  const at = objs.map((o, i) => { const n = pdf.length; pdf += [(i + 1) + ' 0 obj', o, 'endobj', ''].join(nl); return n })
  const xref = pdf.length
  const table = ['xref', '0 ' + (objs.length + 1), '0000000000 65535 f ', ...at.map((n) => String(n).padStart(10, '0') + ' 00000 n ')]
  return pdf + [...table, 'trailer', '<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>', 'startxref', xref, '%%EOF'].join(nl)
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

  /** @typedef {{ key: string, name: string, role: Role, state: 'ok' | 'offline', members: Member[], invites: Map<string, { role: Role }>, entries: Map<string, Entry>, kids: Map<string, Entry[]>, lazy: Map<string, () => void>, incomplete: Set<string>, bin: Array<Entry & { from: string, binned: number, by: { identity: string, name: string } }>, rules: Map<string, import('./api.js').FolderRule>, versions: Map<string, Change[]>, keep: number, noHistory: boolean }} Sp */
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
  /** @type {string[]} */
  const stars = [] // space + id, oldest first
  /** @type {Map<string, Uint8Array>} what the editor saved, by entry id */
  const texts = new Map()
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
  /** SwarmFS's ranks: a custom role (trusted, editor) ranks as a member. @param {string} role */
  const rank = (role) => ({ owner: 5, admin: 4, moderator: 3 })[/** @type {'owner'} */ (role)] ?? 2
  /**
   * May this person write in `folder`, and why: the nearest rule that names them or has a `minRole` decides; owner and admins
   * always write, a reader never.
   * @param {Sp} s @param {string} identity @param {string} role @param {string} folder
   * @returns {{ allowed: boolean, from: 'role' | 'minRole' | 'override', folder: string | null }}
   */
  function decide (s, identity, role, folder) {
    if (role === 'owner' || role === 'admin') return { allowed: true, from: 'role', folder: null }
    if (role === 'reader') return { allowed: false, from: 'role', folder: null }
    for (let id = folder; ; id = s.entries.get(id)?.parent ?? s.key) {
      const r = s.rules.get(id)
      const o = r?.members?.find((m) => m.identity === identity)
      if (o) return { allowed: o.write, from: 'override', folder: id }
      if (r?.minRole) return { allowed: rank(role) >= rank(r.minRole), from: 'minRole', folder: id }
      if (id === s.key) return { allowed: true, from: 'role', folder: null }
    }
  }
  /** The nearest rule up the tree, and where it is set. @param {Sp} s @param {string} folder */
  function effective (s, folder) {
    for (let id = folder; ; id = s.entries.get(id)?.parent ?? s.key) {
      const r = s.rules.get(id)
      if (r) return { ...r, folder: id }
      if (id === s.key) return null
    }
  }
  /** Writing in these folders: refused before anything changes, naming the folder the rule is set on. @param {Sp} s @param {...string} folders */
  function canWrite (s, ...folders) {
    if (s.role === 'reader') throw new ApiError('NOT_ALLOWED', 'You can read this space but not change it.')
    for (const f of folders) {
      const d = decide(s, 'me', s.role, f)
      if (!d.allowed) throw new ApiError('NOT_ALLOWED', 'A rule limits who writes in this folder.', d.folder ?? undefined)
    }
  }
  /** @param {Sp} s @param {Entry} e @returns {Change[]} what the entry has been through: made once, unless it has more */
  const versionsOf = (s, e) => s.versions.get(e.id) ?? [{ id: e.id, kind: e.kind, name: e.name, version: 1, by: e.by ?? ME, time: e.mtime ?? NOW - 30 * DAY, size: e.size, hash: e.kind === 'file' ? 'h-' + e.id : null, changes: ['added'], counts: true, held: true }]
  /** @param {Sp} s @param {Entry} e @param {Change['changes']} changes @param {Partial<Change>} [o] */
  function record (s, e, changes, o = {}) {
    const all = versionsOf(s, e).slice()
    all.push({ id: e.id, kind: e.kind, name: e.name, version: all.length + 1, by: ME, time: Date.now(), size: e.size, hash: all[all.length - 1].hash, changes, counts: true, held: true, ...o })
    s.versions.set(e.id, all)
  }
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
    const s = { key, name, role, state, members, invites: new Map(), entries: new Map(), kids: new Map(), lazy: new Map(), incomplete: new Set(), bin: [], rules: new Map(), versions: new Map(), keep: 30, noHistory: false }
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

  // Handbook: I am an editor; Policies is for admins only, so the controls grey out there.
  const hb = space('handbook', 'Team handbook', 'editor', crew([['elena', 'owner', true, 1], ['milo', 'admin', false, 1], ['june', 'editor', false, 1]], 'editor'))
  const policies = add(hb, 'handbook', 'folder', 'Policies')
  add(hb, 'handbook', 'folder', 'Notes')
  add(hb, policies.id, 'file', 'Code of conduct.md', { size: 8200, by: elena, holders: [held('elena-d', 'elena', 'MacBook', true)] })
  add(hb, 'handbook', 'file', 'Onboarding.md', { size: 4100, holders: [here('Onboarding.md')] })
  hb.rules.set(policies.id, { minRole: 'admin' })
  // history to look at: Roadmap Q4 was edited twice (the oldest version has no online holder), Guidelines is admins' only
  const road = [...st.entries.values()].find((e) => e.name === 'Roadmap Q4.pdf')
  if (road) {
    const v = (/** @type {number} */ n, /** @type {number} */ ago, /** @type {{ identity: string, name: string }} */ by, /** @type {Change['changes']} */ changes, /** @type {number} */ size, /** @type {boolean} */ heldHere) => ({ id: road.id, kind: /** @type {const} */ ('file'), name: road.name, version: n, by, time: NOW - ago, size, hash: 'road-' + n, changes, counts: true, held: heldHere })
    st.versions.set(road.id, [v(1, 20 * DAY, ME, ['added'], 4.1e6, false), v(2, 6 * DAY, elena, ['edited'], 4.8e6, true), v(3, 3 * HOUR, ME, ['edited'], 5.2e6, true)])
  }
  st.rules.set(brand.id, { minRole: 'admin' })
  fam.noHistory = true

  space('scratch', 'Scratch', 'owner', crew([], 'owner'))
  space('old', 'Old team', 'editor', crew([['june', 'owner', false, 1]], 'editor'), 'offline')

  links = [
    { path: '~/Studio', space: 'studio', folder: 'studio', paused: null, blocked: [{ path: 'Brand/logo-v2.svg', folder: brand.id }] },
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

  /** Copies entries (folders deep) into a folder of a space: a taken name gets a number; a move removes the originals after. @param {string} space @param {string[]} ids @param {string} toSpace @param {string} folder @param {boolean} remove @returns {Promise<Entry[]>} */
  async function copyTo (space, ids, toSpace, folder, remove) {
    await tick()
    const from = sp(space)
    const to = sp(toSpace)
    canWrite(to, folder)
    if (!Array.isArray(ids) || !ids.length) throw new ApiError('INVALID_PARAMS')
    /** @param {Entry} e @param {string} into @returns {Entry} */
    const place = (e, into) => {
      let name = e.name
      for (let n = 2; kidsOf(to, into).some((x) => x.name === name); n++) name = e.name.replace(/(\.[^.]*)?$/, ` ${n}$1`)
      const made = add(to, into, e.kind, name, e.kind === 'file' ? { holders: e.holders.map((h) => ({ ...h })) } : {})
      if (e.kind === 'file') Object.assign(made, { size: e.size, mtime: e.mtime, hash: e.hash })
      born(to, made)
      for (const child of e.kind === 'folder' ? kidsOf(from, e.id) : []) place(child, made.id)
      return made
    }
    const made = ids.map((i) => copy(place(entry(from, i), folder)))
    emit('change', { space: toSpace })
    if (remove) for (const i of ids) await api.remove(space, i)
    return made
  }
  /** A made entry has its first version now, not when the made-up data says. @param {Sp} s @param {Entry} e */
  const born = (s, e) => { s.versions.set(e.id, [{ ...versionsOf(s, e)[0], time: Date.now(), by: ME }]) }

  /** A version's content written back as the newest edit: its bytes first, from an online device (progress, cancel). @param {Sp} s @param {string} id @param {number} version */
  async function restoreVersion (s, id, version) {
    live(s)
    const e = entry(s, id)
    canWrite(s, e.parent)
    const v = versionsOf(s, e).find((c) => c.version === version)
    if (!v || !v.counts || e.kind !== 'file') throw new ApiError('NOT_FOUND')
    if (!v.held) { await new Promise((r) => setTimeout(r, fetchMs / 4)); throw new ApiError('CONTENT_UNAVAILABLE') }
    await fetchFile(s, e, undefined, fetchMs)
    e.size = v.size
    e.mtime = Date.now()
    e.by = ME
    record(s, e, ['restored'], { size: v.size, hash: v.hash })
    emit('change', { space: s.key })
    return copy(e)
  }

  /**
   * Every file under `folder` as it stood at `asOf`: what changed since goes back, what did not exist goes to the bin,
   * what was binned since comes back. A job (progress, cancel); the mock fakes its work in steps.
   * @param {Sp} s @param {string} folder @param {number} asOf @returns {Promise<import('./api.js').RevertReport>}
   */
  async function revert (s, folder, asOf) {
    await tick()
    canManage(s)
    if (folder !== s.key) entry(s, folder)
    const job = 'revert-' + ++counter
    let stopped = false
    fetching.set(job, { stop: () => { stopped = true } })
    const name = folder === s.key ? s.name : entry(s, folder).name
    const tell = (/** @type {string} */ phase) => emit('progress', { space: s.key, id: job, phase, path: name, done: 0, size: 0, all: { done: 0, size: 0, files: 0, count: 0 } })
    tell('revert')
    /** @type {import('./api.js').RevertReport} */
    const report = { restored: [], failed: [], skipped: 0, own: 0, note: null }
    try {
      const inside = [...s.entries.values()].filter((e) => e.kind === 'file' && (folder === s.key || under(s, e.id, folder)))
      for (const e of inside) {
        if (importMs) await new Promise((r) => setTimeout(r, importMs / 8 / inside.length)) // the whole job takes about an eighth of an import
        if (stopped) throw new ApiError('CANCELLED')
        const all = versionsOf(s, e)
        const then = all.filter((c) => c.time <= asOf).pop()
        if (!then) { // did not exist yet: to the bin
          s.entries.delete(e.id)
          s.kids.set(e.parent, (s.kids.get(e.parent) ?? []).filter((x) => x.id !== e.id))
          record(s, e, ['binned'])
          s.bin.unshift({ ...e, from: e.parent, binned: Date.now(), by: ME })
          report.restored.push({ id: e.id, name: e.name, what: ['removed'] })
          continue
        }
        const what = [...(then.name !== e.name ? ['name'] : []), ...(then.hash !== all[all.length - 1].hash ? ['content'] : [])]
        if (!what.length) { report.skipped++; continue }
        if (what.includes('content') && !then.held) { report.failed.push({ id: e.id, name: e.name, code: 'CONTENT_UNAVAILABLE', message: 'No device that holds this version is online.' }); continue }
        if (all.some((c) => c.time > asOf && c.by.identity === 'me')) report.own++
        e.name = then.name
        e.size = then.size
        e.mtime = Date.now()
        record(s, e, ['restored'], { size: then.size, hash: then.hash })
        report.restored.push({ id: e.id, name: e.name, what })
      }
      if (report.own) report.note = `${report.own} of the changes undone were your own.`
      emit('change', { space: s.key })
      return report
    } finally { fetching.delete(job); tell('done') }
  }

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
      canWrite(s, parent)
      if (nameError(name)) throw new ApiError('INVALID_NAME')
      if (kidsOf(s, parent).some((e) => e.name === name.trim())) throw new ApiError('EXISTS')
      const e = add(s, parent, 'folder', name.trim())
      born(s, e)
      emit('change', { space })
      return copy(e)
    },
    async rename (space, id, name) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const e = entry(s, id)
      canWrite(s, e.parent)
      if (nameError(name)) throw new ApiError('INVALID_NAME')
      if (kidsOf(s, e.parent).some((x) => x.id !== id && x.name === name.trim())) throw new ApiError('EXISTS')
      e.name = name.trim()
      record(s, e, ['renamed'])
      s.kids.get(e.parent)?.sort(byName)
      emit('change', { space })
      return copy(e)
    },
    async move (space, id, folder) {
      await tick()
      const s = sp(space)
      canWrite(s)
      const e = entry(s, id)
      canWrite(s, e.parent, folder)
      if (e.kind === 'folder' && under(s, folder, id)) throw new ApiError('MOVE_INTO_SELF')
      if (kidsOf(s, folder).some((x) => x.name === e.name)) throw new ApiError('EXISTS')
      s.kids.set(e.parent, (s.kids.get(e.parent) ?? []).filter((x) => x.id !== id))
      e.parent = folder
      record(s, e, ['moved'])
      const list = kidsOf(s, folder)
      list.push(e)
      list.sort(byName)
      s.kids.set(folder, list)
      emit('change', { space })
      return copy(e)
    },
    /** A text file for the editor: made-up text, kept in memory once saved. `hash` is the last version's, so a save from an older one is a conflict. */
    async read (space, id) {
      await tick()
      const s = sp(space)
      const e = entry(s, id)
      if (e.kind !== 'file') throw new ApiError('INVALID_PARAMS')
      if ((e.size ?? 0) > 5 * 1024 * 1024) throw new ApiError('TOO_LARGE', 'Larger than 5 MiB: open it with another app.')
      // no TextEncoder: this file also runs in the Bare tests
      const bytes = texts.get(e.id) ?? Uint8Array.from(unescape(encodeURIComponent(`# ${e.name}

Made-up text for the demo.
`)), (c) => c.charCodeAt(0))
      const v = versionsOf(s, e)
      return { bytes, hash: v[v.length - 1].hash ?? '', name: e.name, size: bytes.length }
    },
    async write (space, id, bytes, base) {
      await tick()
      const s = sp(space)
      const e = entry(s, id)
      canWrite(s, e.parent)
      const v = versionsOf(s, e)
      if (base && base !== v[v.length - 1].hash) throw new ApiError('CONFLICT', 'Someone else edited this meanwhile.')
      texts.set(e.id, Uint8Array.from(bytes))
      e.size = bytes.length
      e.mtime = Date.now()
      e.by = ME
      const hash = 'w' + ++counter
      record(s, e, ['edited'], { size: e.size, hash })
      emit('change', { space })
      return { hash }
    },
    /** The demo shows made-up bytes: a picture drawn from the name, a second of silence for audio, no video. */
    async view (space, id) {
      await tick()
      const e = entry(sp(space), id)
      if (e.kind !== 'file') throw new ApiError('INVALID_PARAMS')
      const kind = fileKind(e.name)
      if (kind === 'image') {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#ddd"/><text x="320" y="210" font-size="28" text-anchor="middle" font-family="monospace">${e.name.replace(/[<&>]/g, '')}</text></svg>`
        return { url: 'data:image/svg+xml,' + encodeURIComponent(svg), type: 'image/svg+xml', name: e.name, size: e.size ?? 0 }
      }
      if (viewKind(e.name) === 'pdf') return { url: 'data:application/pdf;base64,' + btoa(madePdf(e.name)), type: 'application/pdf', name: e.name, size: e.size ?? 0 }
      if (kind === 'audio') {
        const rate = 8000
        const pcm = rate // one second of 8-bit silence
        const head = (/** @type {number} */ n) => String.fromCharCode(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255)
        const wav = 'RIFF' + head(36 + pcm) + 'WAVEfmt ' + head(16) + '  ' + head(rate) + head(rate) + '  ' + 'data' + head(pcm) + ''.repeat(pcm)
        return { url: 'data:audio/wav;base64,' + btoa(wav), type: 'audio/wav', name: e.name, size: wav.length }
      }
      throw new ApiError('NOT_SUPPORTED', 'The demo shows pictures and plays silence; the real app plays the file.')
    },
    async copy (space, ids, toSpace, folder) { return copyTo(space, ids, toSpace, folder, false) },
    async moveTo (space, ids, toSpace, folder) { return copyTo(space, ids, toSpace, folder, true) },
    async remove (space, id) {
      await tick()
      const s = sp(space)
      const e = entry(s, id)
      canWrite(s, e.parent)
      record(s, e, ['binned'])
      s.kids.set(e.parent, (s.kids.get(e.parent) ?? []).filter((x) => x.id !== id))
      s.entries.delete(id)
      if (s.members.length > 1) s.bin.unshift({ ...e, from: e.parent, binned: Date.now(), by: ME })
      emit('change', { space })
    },
    async bin (space) { await tick(); return sp(space).bin.map((e) => ({ ...copy(e), from: e.from, binned: e.binned, by: e.by })) },
    async restore (space, id, version, { folder } = {}) {
      await tick()
      const s = sp(space)
      if (version !== undefined) return restoreVersion(s, id, version)
      const i = s.bin.findIndex((e) => e.id === id)
      if (i < 0) throw new ApiError('NOT_FOUND')
      const b = s.bin[i]
      const parent = folder ?? (s.entries.has(b.from) || b.from === s.key ? b.from : s.key)
      canWrite(s, parent)
      s.bin.splice(i, 1)
      const e = add(s, parent, b.kind, b.name, { id: b.id, size: b.size, mtime: b.mtime, by: b.by, holders: b.holders })
      record(s, e, ['restored'])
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
    async cancelAll () { const all = [...fetching.values()]; for (const f of all) f.stop(); return all.length },
    async addFiles (space, folder) { return api.drop(space, folder, [{ name: 'Photo 01.jpg', size: 3.1e6 }, { name: 'Notes.txt', size: 4200 }].map((f) => /** @type {File} */ (/** @type {unknown} */ (f)))) },
    async addFolder (space, folder) {
      await tick()
      const s = sp(space)
      canWrite(s, folder)
      const d = add(s, folder, 'folder', 'Imported ' + ++counter)
      born(s, d)
      add(s, d.id, 'file', 'one.txt', { size: 900, holders: [here('one.txt')] })
      emit('change', { space })
      return [copy(d)]
    },
    async drop (space, folder, files) {
      await tick()
      const s = sp(space)
      canWrite(s, folder)
      const id = 'import-' + ++counter
      const size = files.reduce((n, f) => n + f.size, 0)
      let stopped = false
      if (importMs) fetching.set(id, { stop: () => { stopped = true } })
      let done = 0
      const tell = (/** @type {string} */ phase, /** @type {File | null} */ f, /** @type {number} */ at, /** @type {number} */ n) => emit('progress', { space, id, kind: 'import', to: s.name, phase, path: f?.name ?? '', done: at, size: f?.size ?? 0, all: { done, size, files: n, count: files.length } })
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
          const made = add(s, folder, 'file', name, { size: f.size, mtime: Date.now(), holders: [here(name)] })
          born(s, made)
          out.push(copy(made))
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

    async star (space, id, on = true) {
      await tick()
      entry(sp(space), id)
      const k = space + ' ' + id
      const at = stars.indexOf(k)
      if (on && at === -1) stars.push(k)
      if (!on && at !== -1) stars.splice(at, 1)
      return true
    },
    async starred () {
      await tick()
      return stars.slice().reverse().map((k) => k.split(' ')).flatMap(([space, id]) => {
        const s = sps.find((x) => x.key === space)
        const e = s && s.state === 'ok' ? s.entries.get(id) : null
        return s && e ? [{ space, spaceName: s.name, entry: copy(e) }] : []
      })
    },

    async members (space, folder) {
      await tick()
      const s = sp(space)
      return s.members.map((m) => ({ ...m, ...(folder ? { write: decide(s, m.identity, m.role, folder) } : {}) }))
    },
    async folderRule (space, folder) {
      await tick()
      const s = sp(space)
      const own = s.rules.get(folder)
      return { rule: own ? structuredClone(own) : null, effective: structuredClone(effective(s, folder)) }
    },
    async setFolderRule (space, folder, rule) {
      await tick()
      const s = sp(space)
      canManage(s)
      if (folder !== s.key) entry(s, folder)
      if (rule.minRole && !['admin', 'moderator', 'member', ...s.members.map((m) => m.role)].includes(rule.minRole)) throw new ApiError('NOT_FOUND', `No role "${rule.minRole}" in this space`)
      if (rule.minRole || rule.members?.length) s.rules.set(folder, structuredClone(rule)); else s.rules.delete(folder)
      emit('members', { space, joined: [], left: [] })
      return true
    },
    async canWrite (space, folder) { await tick(); const s = sp(space); return decide(s, 'me', s.role, folder).allowed },
    async history (space, id, { author, limit = PAGE, after } = {}) {
      await tick()
      const s = sp(space)
      if (s.noHistory) throw new ApiError('NOT_ALLOWED', 'This space does not keep a history.')
      const root = id === s.key ? null : s.entries.get(id) ?? s.bin.find((b) => b.id === id)
      if (root === undefined) throw new ApiError('NOT_FOUND')
      /** @type {Entry[]} */
      const all = root && root.kind === 'file' ? [root] : [...s.entries.values(), ...s.bin].filter((e) => !root || e.id === root.id || under(s, e.id, root.id))
      const rows = all.flatMap((e) => versionsOf(s, e)).filter((c) => !author || c.by.identity === author).sort((a, b) => b.time - a.time || b.version - a.version)
      const from = after ? Number(after) : 0
      const items = rows.slice(from, from + limit).map(({ held, ...c }) => ({ ...c, by: { ...c.by } }))
      return { items, next: from + limit < rows.length ? String(from + limit) : null }
    },
    async revertFolder (space, folder, asOf) { return revert(sp(space), folder, asOf) },
    async keepVersions (space) { await tick(); return sp(space).keep },
    async setKeepVersions (space, days) {
      await tick()
      const s = sp(space)
      canManage(s)
      if (!Number.isInteger(days) || days < 0 || days > 3650) throw new ApiError('INVALID_PARAMS', 'days: 0 to 3650')
      s.keep = days
      return true
    },
    async invite (space, { role }) {
      await tick()
      const s = sp(space)
      canManage(s)
      const code = 'sf-' + Math.floor(rand() * 1e9).toString(36) + '-' + Math.floor(rand() * 1e9).toString(36)
      s.invites.set(code, { role })
      return code
    },
    async chats () { await tick(); return [{ key: 'chat-ada', name: 'Ada', identity: 'ada' }, { key: 'chat-ben', name: 'Ben', identity: 'ben' }, { key: 'chat-climbing', name: 'Climbing group', identity: null }] },
    async qr () { return { link: 'hyperscape://invite/', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>' } },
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
    // nobody else edits in the preview: a room of one
    async collabJoin () { await tick(); return { device: 'mock-device' } },
    async collabLeave () { return true },
    async collabSend () { return 0 },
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
