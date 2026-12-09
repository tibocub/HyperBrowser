// A page reaches the person's files spaces only with the `files` permission (spec 038). No path comes from a page:
// the shell's dialogs give `link` and `drop` theirs, `open` and `reveal` answer with ones made here.
import fs from 'fs'
import path from 'path'
import { floor, freeSpace } from 'swarmfs/lib/trash.js'
import { BIN } from 'swarmfs/lib/types.js'
import crypto from 'hypercore-crypto'
import b4a from 'b4a'
import { linkOrCopy } from './projects.js'
import * as live from './live.js'
import { unwrap } from './links.js'

const CIRCLES = 'hyperscape/circles'
const IGNORE = '.swarmfsignore'
const KEY = /^[ybndrfg8ejkmcpqxot1uwisza345h769]{52}$/
const NAME_MAX = 64
const PAGE_MAX = 500
const DROP_MAX = 1000
const IGNORE_MAX = 64 * 1024
const SWARM_FILES = 1000
const ROLES = ['admin', 'trusted', 'editor', 'reader']
const EVENTS = ['change', 'sync', 'progress', 'members', 'spaces', 'seed', 'bandwidth', 'collab']
const WRITERS_MS = 5000 // who may write a file, as far as a live room is listened to
const COPY_CHUNK = 1024 * 1024
const STREAMS_MAX = 50 // transfers a page may read from at once
const STREAM_KEEP_MS = 10 * 60 * 1000 // a reader outlives its last read this long
const STREAM_READ_MAX = 1024 * 1024 // one read of a stream: the shell asks for less
const OPENED_KEEP_MS = 24 * 60 * 60 * 1000 // a link made to open a file is kept this long after it was last opened
const DOWNLOAD_PARALLEL = 4 // files of a download fetched at once
const TELL_MS = 250 // a job's progress events: at most 4 a second, like SwarmFS's fetching
const METER_MS = 500 // the bandwidth event: at most 2 a second

/** @param {string} code @param {string} message */
const error = (code, message) => Object.assign(new Error(message), { code })
/** @param {unknown} v @returns {v is string} */
const str = (v) => typeof v === 'string' && v.length > 0

// Bare has no AbortController, and SwarmFS's fetch reads only `aborted`, `addEventListener` and `removeEventListener` of its signal.
/** @typedef {{ signal: { aborted: boolean, addEventListener: (type: string, fn: () => void) => void, removeEventListener: (type: string, fn: () => void) => void }, abort: () => void }} Stop */
/** @returns {Stop} */
function stopper () {
  /** @type {Array<() => void>} */
  const fns = []
  const signal = { aborted: false, addEventListener: (/** @type {string} */ _, /** @type {() => void} */ fn) => { fns.push(fn) }, removeEventListener: (/** @type {string} */ _, /** @type {() => void} */ fn) => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1) } }
  return { signal, abort () { if (!signal.aborted) { signal.aborted = true; for (const fn of fns) fn() } } }
}

/**
 * @param {object} opts
 * @param {import('./types.js').SwarmFS} opts.sfs
 * @param {string} opts.dir the engine folder
 * @param {(method: string, p: import('./types.js').Params) => Promise<unknown>} opts.seed the engine's seed.* calls
 */
export function files ({ sfs, dir, seed }) {
  const hg = sfs.hg
  const me = hg.identity.publicKey
  const SETTINGS = path.join(dir, 'files.json') // this device's own: never in a shared setting
  /** @type {{ minFree?: number, deviceName?: string, showHoldings?: boolean }} */
  let mine = {}
  /** @type {Set<string>} spaces whose holdings this device has shown (SwarmFS keeps them private until asked) */
  const shown = new Set()
  /** @type {Set<string>} files spaces already known to be one */
  const known = new Set()
  /** @type {Map<string, { stop: Stop, done: Promise<{ path: string }> }>} */
  const fetching = new Map()
  let copies = 0
  /** @type {Set<(e: any) => void>} listeners of the import jobs' progress */
  const importing = new Set()
  /** @type {Set<(e: any) => void>} listeners of the bandwidth event: the meter runs while there is one */
  const meters = new Set()
  /** @type {{ at: number, up: number, down: number, upRate: number, downRate: number }} */
  let tick = { at: Date.now(), up: 0, down: 0, upRate: 0, downRate: 0 }
  /** @type {any} */
  let meter = null

  async function start () {
    try { mine = JSON.parse(await fs.promises.readFile(SETTINGS, 'utf-8')) } catch {}
    if (typeof mine.minFree === 'number') /** @type {{ minFree?: number }} */ (sfs).minFree = mine.minFree
  }

  /**
   * A page's files.* call.
   * @param {string} method
   * @param {any[]} args the page's (or the shell's, for a path): checked here
   */
  async function call (method, [a, b, c, d]) {
    if (method.startsWith('seed.')) return seedCall(method, a, b, c)
    switch (method) {
      case 'spaces': return spaces()
      case 'create': return create(a)
      case 'join': return join(a)
      case 'leave': await space(a); await sfs.leave(a); return true
      case 'list': return (await space(a)).list(folderOf(a, b), page(c))
      case 'get': return (await space(a)).get(id(b))
      case 'mkdir': return (await space(a)).mkdir(name(c), { parent: folderOf(a, b) })
      case 'rename': return (await space(a)).rename(id(b), name(c))
      case 'move': return (await space(a)).move(id(b), folderOf(a, c))
      case 'remove': await (await space(a)).remove(id(b)); return true
      case 'bin': return (await space(a)).bin()
      case 'restore': return restore(a, b, c, d)
      case 'emptyBin': return (await space(a)).emptyBin()
      case 'trash': return trash()
      case 'emptyTrash': return sfs.emptyTrash()
      case 'open': return open(a, b)
      case 'view': return view(a, b)
      case 'readStream': return readStream(a, b, c)
      case 'read': return read(a, b)
      case 'write': return write(a, b, c, d)
      case 'collabJoin': return collabJoin(a, b)
      case 'collabLeave': return collabLeave(a, b)
      case 'collabSend': return collabSend(a, b, c, d)
      case 'reveal': return reveal(a, b)
      case 'download': return download(a, b, c)
      case 'copy': return copyTo(a, b, c, d, false)
      case 'moveTo': return copyTo(a, b, c, d, true)
      case 'cancel': fetching.get(/** @type {string} */ (a))?.stop.abort(); return true // an unknown id is a no-op: the shell calls it with '' to have the permission asked first
      case 'cancelAll': { // everything running: imports, downloads, copies, reverts, fetches for opening
        const stops = new Set([...fetching.values()].map((f) => f.stop))
        for (const stop of stops) stop.abort()
        return stops.size
      }
      case 'bandwidth': return bandwidth()
      case 'drop': return drop(a, b, c)
      case 'swarm': return swarm(a)
      case 'recent': return recent(a)
      case 'star': await space(a); await sfs.star(/** @type {string} */ (a), id(b), c !== false); return true
      case 'starred': return starred()
      case 'storage': return storage()
      case 'members': return members(a, b)
      case 'folderRule': return (await space(a)).folderRule(folderOf(a, b))
      case 'setFolderRule': await (await space(a)).setFolderRule(folderOf(a, b), ruleOf(c)); return true
      case 'canWrite': return (await space(a)).canWrite(folderOf(a, b))
      case 'history': return history(a, b, c)
      case 'revertFolder': return revertFolder(a, b, c)
      case 'keepVersions': return (await space(a)).keepVersions()
      case 'setKeepVersions': await (await space(a)).setKeepVersions(Number.isInteger(b) ? b : fail('a number of days')); return true
      case 'invite': return invite(a, b)
      case 'revokeInvite': await (await space(a)).revokeInvite(str(b) ? b : fail('a code')); return true
      case 'setRole': return setRole(a, b, c)
      case 'removeMember': await (await space(a)).removeMember(identity(b)); return true
      case 'links': return links()
      case 'link': return link(a, b, c)
      case 'unlink': await sfs.unlink((await linked(a)).path); return true
      case 'confirm': await sfs.confirm((await linked(a)).path); return true
      case 'ignore': return fs.promises.readFile(path.join((await linked(a)).path, IGNORE), 'utf-8').catch(() => '')
      case 'setIgnore': return setIgnore(a, b)
      case 'settings': return settings()
      case 'setSettings': return setSettings(a)
      case 'devices': return devices()
      default: throw error('UNKNOWN_METHOD', 'no files.' + method)
    }
  }

  /** @param {string} what @returns {never} */
  function fail (what) { throw error('INVALID_PARAMS', 'needs ' + what) }
  /** @param {unknown} v */
  const id = (v) => str(v) ? v : fail('an id')
  /** @param {unknown} v */
  const identity = (v) => str(v) && KEY.test(v) ? v : fail("a person's key")
  /** @param {unknown} v */
  function name (v) {
    if (typeof v !== 'string') fail('a name')
    return /** @type {string} */ (v)
  }
  /** @param {unknown} key @param {unknown} folder the top is the space's key */
  function folderOf (key, folder) { return str(folder) ? folder : fail('a folder') }
  /** @param {any} o */
  function page (o) {
    return { after: str(o?.after) ? o.after : undefined, limit: Math.min(PAGE_MAX, Number.isInteger(o?.limit) && o.limit > 0 ? o.limit : 100) }
  }

  /** @param {string} key */
  async function isFiles (key) {
    if (known.has(key)) return true
    const s = hg.spaces().find((x) => x.key === key)
    if (!s || s.parent) return false
    let ring = false
    try { ring = !!hg.space(key).circle } catch {}
    if (ring || ((await hg.settings())[CIRCLES] || {})[key]) return false
    if (await sfs.site(key, { timeout: 0 }).then(() => true, () => false)) return false
    known.add(key)
    return true
  }

  // Without this the other members' devices never show as holders and every file of theirs reads Unavailable. SwarmFS
  // writes the `has` records when holdings are turned on and after a linked folder's pass, not after `add` or `fetch`
  // (request F21), so this asks again after each.
  /** @param {any} d @param {string} key */
  async function announce (d, key) {
    if (mine.showHoldings === false) return
    await d.showHoldings(true).catch(() => shown.delete(key))
  }

  /** The drive of one of the person's files spaces: sites, circles and conversations are not reachable. @param {unknown} key */
  async function space (key) {
    if (typeof key !== 'string' || !KEY.test(key) || !(await isFiles(key))) throw error('NOT_FOUND', 'not one of your files spaces')
    await hg.space(key).ready() // a space joined on another device stays closed until used
    const d = sfs.space(key)
    if (!shown.has(key)) { shown.add(key); await announce(d, key) }
    return d
  }

  async function spaces () {
    /** @type {any[]} */
    const out = []
    for (const { key, name } of hg.spaces()) if (await isFiles(key)) out.push(await asSpace(key, name ?? '').catch(() => null))
    return out.filter(Boolean)
  }

  /** @param {string} key @param {string} title */
  async function asSpace (key, title) {
    const d = await space(key)
    const people = (await d.members()).filter((m) => !m.removed && !m.banned)
    const top = await d.list(d.top, { limit: 1, timeout: 0 })
    // shortcut: "offline" is an empty, incomplete top: nobody who holds the space is here to say more
    return { key, name: title, role: (await hg.space(key).getRole(me).catch(() => null)) || 'reader', members: people.length, online: people.filter((m) => m.online).length, state: top.complete || top.items.length ? 'ok' : 'offline' }
  }

  /** @param {unknown} title */
  async function create (title) {
    if (typeof title !== 'string' || !title.trim() || title.length > NAME_MAX) throw error('INVALID_NAME', `a space's name is 1 to ${NAME_MAX} characters`)
    const drive = await sfs.createSpace(title.trim())
    return asSpace(drive.key, title.trim())
  }

  // A files space's invite only: a site's or a circle's link is not for this app.
  /** @param {unknown} pasted */
  async function join (pasted) {
    const code = unwrap(pasted, ['invite'])
    if (!str(code)) fail("an invite")
    const before = new Set(hg.spaces().map((x) => x.key))
    const drive = await sfs.join(/** @type {string} */ (code))
    if (!(await isFiles(drive.key))) {
      if (!before.has(drive.key)) await sfs.leave(drive.key).catch(() => {})
      throw error('NOT_ALLOWED', "that link is not a files space's invite")
    }
    return asSpace(drive.key, drive.name ?? '')
  }

  // The cache is SwarmFS's app storage (its cap, its eviction, `used.requested`), where a file is named by its hash: the
  // extension is what picks the app, but the app's title and "Show in folder" would show the hash. So what is opened
  // is a hard link to it named as the entry is, in `opened/<hash start>/`: no second copy of the bytes (a copy where
  // links are not possible), and SwarmFS's accounting never sees it. A link outlives the cache entry's eviction, so
  // each open first removes the links whose cache file is gone (a link count of 1) or that were not opened for a day.
  /**
   * @param {string} cached the cache file
   * @param {{ hash: string | null, name: string }} e
   * @returns {Promise<string>}
   */
  async function named (cached, e) {
    const root = path.join(dir, 'opened')
    await pruneOpened(root)
    const safe = e.name.replace(/[<>:"/\\|?*\0-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 120)
    if (!safe || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(safe)) return cached // a name Windows can't have: the hash's
    const folder = path.join(root, (e.hash ?? '').slice(0, 16))
    const to = path.join(folder, safe)
    await fs.promises.mkdir(folder, { recursive: true })
    const have = await fs.promises.stat(to).catch(() => null)
    const same = have && (await fs.promises.stat(cached)).ino === have.ino
    if (!same) {
      await fs.promises.rm(to, { force: true }) // another file of the same name and start of hash: not this content
      await linkOrCopy(cached, to)
    }
    const now = new Date()
    await fs.promises.utimes(to, now, (await fs.promises.stat(to)).mtime).catch(() => {}) // opened now (atime), the file's own time kept
    return to
  }

  /** @param {string} root */
  async function pruneOpened (root) {
    for (const folder of await fs.promises.readdir(root).catch(() => /** @type {string[]} */ ([]))) {
      const at = path.join(root, folder)
      for (const name of await fs.promises.readdir(at).catch(() => /** @type {string[]} */ ([]))) {
        const st = await fs.promises.stat(path.join(at, name)).catch(() => null)
        if (st && (st.nlink === 1 || Date.now() - st.atimeMs > OPENED_KEEP_MS)) await fs.promises.rm(path.join(at, name), { force: true }).catch(() => {}) // open in an app: left (Windows refuses)
      }
      await fs.promises.rmdir(at).catch(() => {}) // only when empty
    }
  }

  /** @param {unknown} key @param {unknown} entry */
  async function open (key, entry, /** @type {((reader: { size: number, read: (offset: number, length: number) => Promise<Uint8Array> }) => void) | undefined} */ onstart = undefined) {
    const d = await space(key)
    const e = await d.get(id(entry))
    if (e.kind !== 'file' || !e.hash) throw error('INVALID_PARAMS', 'a folder has no bytes to open')
    const running = fetching.get(e.id)
    if (running) return running.done
    const ext = /^\.[A-Za-z0-9]{1,12}$/.test(path.extname(e.name)) ? path.extname(e.name) : ''
    const full = path.join(sfs.appStorage, e.hash + ext)
    const stop = stopper()
    const done = (async () => {
      await fs.promises.mkdir(sfs.appStorage, { recursive: true })
      try {
        const got = { path: (await d.fetch(e.id, full, { signal: /** @type {AbortSignal} */ (/** @type {unknown} */ (stop.signal)), onstart })).path }
        await announce(d, /** @type {string} */ (key))
        return { path: got.path === full ? await named(full, e) : got.path } // a file held elsewhere here opens where it is
      } catch (err) {
        if (/** @type {{ code?: string }} */ (err).code === 'EXISTS') return { path: await named(full, e) } // named by its hash: the same bytes
        throw err
      }
    })().finally(() => fetching.delete(e.id))
    done.catch(() => {})
    fetching.set(e.id, { stop, done })
    return done
  }

  /**
   * Copies files to a folder the person chose (the shell's dialog gave `dest`): a folder keeps its structure, a taken
   * name gets a number. One stop for the whole download: `cancel` of any selected id ends it.
   * @param {unknown} key @param {unknown} ids @param {unknown} dest
   */
  async function download (key, ids, dest) {
    const d = await space(key)
    if (!Array.isArray(ids) || !ids.length || ids.length > DROP_MAX || !ids.every(str)) throw error('INVALID_PARAMS', `download takes 1 to ${DROP_MAX} ids`)
    if (!str(dest) || !path.isAbsolute(dest) || !(await fs.promises.stat(dest).catch(() => null))?.isDirectory()) throw error('INVALID_PARAMS', 'download needs a folder')
    const stop = stopper()
    let count = 0
    // One job for the whole download, told as `download` events (files done of all, bytes): what the page lists and can stop
    /** @type {Job} */
    const job = { space: /** @type {string} */ (key), id: 'download-' + Date.now().toString(36) + '-' + copies++, kind: 'download', to: '', at: 0, done: 0, size: 0, files: 0, count: 0, stop }
    fetching.set(job.id, { stop, done: Promise.resolve({ path: '' }) })
    /** @type {Set<string>} */
    const taken = new Set() // names given in this job to files not yet written: lstat can't see them
    /** @param {string} into @param {string} wanted */
    const freeName = async (into, wanted) => {
      if (wanted === '.' || wanted === '..' || /[\\/\0]/.test(wanted)) throw error('INVALID_NAME', 'not a usable name') // a peer's names are not trusted
      for (let n = 2, name = wanted; ; name = wanted.replace(/(\.[^.]*)?$/, ` ${n++}$1`)) {
        if (!taken.has(path.join(into, name)) && !(await fs.promises.lstat(path.join(into, name)).catch(() => null))) return name
      }
    }
    /** @type {Array<() => Promise<void>>} */
    const fetches = []
    /** @type {string[]} */
    const toFetch = [] // roots to download: listed for SwarmFS's crash check in one go
    // Folders are made as they are walked; each file is a fetch for the pool below
    /** @param {any} e @param {string} into @returns {Promise<void>} */
    const walk = async (e, into) => {
      if (stop.signal.aborted) throw error('CANCELLED', 'cancelled')
      const at = path.join(into, await freeName(into, e.name))
      taken.add(at)
      if (e.kind === 'folder') {
        await fs.promises.mkdir(at)
        for (let after = /** @type {string | undefined} */ (undefined); ;) {
          const r = await d.list(e.id, { after, limit: PAGE_MAX })
          for (const child of r.items) await walk(child, at)
          if (r.items.length < PAGE_MAX) break
          after = r.items[r.items.length - 1].id
        }
      } else {
        if (e.hash && !e.holders.some((/** @type {{ path?: string }} */ h) => h.path)) toFetch.push(e.hash)
        job.count++
        job.size += e.size ?? 0
        fetches.push(async () => {
          tell(job, 'download', e.name, 0, e.size ?? 0, true)
          const into = path.dirname(at)
          const got = await d.fetch(e.id, at, { signal: /** @type {AbortSignal} */ (/** @type {unknown} */ (stop.signal)) }).catch(async (/** @type {unknown} */ err) => {
            // SwarmFS leaves its resume marker (`<name>.part…`) beside a stopped fetch: not in the person's folder
            for (const left of await fs.promises.readdir(into)) if (left.startsWith(path.basename(at) + '.part')) await fs.promises.rm(path.join(into, left), { force: true })
            throw err
          })
          if (path.resolve(got.path) !== at) await fs.promises.copyFile(got.path, at, fs.constants.COPYFILE_EXCL) // already held here: fetch gives that path, no copy
          count++
          job.files++
          job.done += e.size ?? 0
          tell(job, 'download', e.name, e.size ?? 0, e.size ?? 0)
        })
      }
    }
    const done = (async () => {
      for (const i of ids) await walk(await d.get(i), dest)
      await sfs.prepareFetch(toFetch)
      // Fetched a few at a time: each file has its own asking, opening and flushing to wait for, which the others hide
      let failure = /** @type {unknown} */ (null)
      await Promise.all(Array.from({ length: Math.min(DOWNLOAD_PARALLEL, fetches.length) }, async () => {
        for (let next; failure === null && (next = fetches.shift());) {
          try { await next() } catch (err) { failure ??= err; stop.abort() } // the others stop with it; what is thrown is the first cause
        }
      }))
      if (failure !== null) throw failure
      await announce(d, /** @type {string} */ (key))
      return { path: dest, count }
    })().finally(() => {
      for (const i of ids) if (fetching.get(i)?.stop === stop) fetching.delete(i)
      fetching.delete(job.id)
      tell(job, 'done', '', 0, 0, true)
    })
    done.catch(() => {})
    for (const i of ids) if (!fetching.has(i)) fetching.set(i, { stop, done: /** @type {Promise<any>} */ (done) })
    return done
  }

  // For the viewer: the bytes where they can be read, not opened by the system. A file held here is read where it is; one that
  // is not is read from the peers range by range (`readStream`, a token for a SwarmFS reader): only what is looked at is fetched,
  // kept for others and evicted when room is needed. Looking at a file is not downloading it.
  /** @type {Map<string, { read: (offset: number, length: number) => Promise<Uint8Array>, size: number }>} token -> the reader of a transfer */
  const streams = new Map()
  /** @type {Map<string, string>} entry id -> the token of its transfer under way */
  const streamOf = new Map()
  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const expiry = new Map()
  /** A reader lives while it is read, and a while after: the player may be paused. @param {string} token @param {string} entryId */
  function keep (token, entryId) {
    clearTimeout(expiry.get(token))
    expiry.set(token, setTimeout(() => { expiry.delete(token); streams.delete(token); if (streamOf.get(entryId) === token) streamOf.delete(entryId) }, STREAM_KEEP_MS).unref?.() ?? undefined)
  }
  /** @param {unknown} key @param {unknown} entry */
  async function view (key, entry) {
    const e = await (await space(key)).get(id(entry))
    if (e.kind !== 'file' || !e.hash) throw error('INVALID_PARAMS', 'a folder has no bytes to show')
    const here = e.holders.find((/** @type {{ path?: string | null }} */ h) => h.path)?.path
    if (here) return { path: here, name: e.name, size: (await fs.promises.stat(here)).size }
    const going = streamOf.get(e.id)
    if (going && streams.has(going)) return { stream: going, name: e.name, size: /** @type {{ size: number }} */ (streams.get(going)).size }

    const reader = await (await space(key)).stream(e.id)
    if (!reader) { // small enough to be in its record: the file itself
      const got = await open(key, entry)
      return { path: got.path, name: e.name, size: (await fs.promises.stat(got.path)).size }
    }
    const token = b4a.toString(crypto.randomBytes(16), 'hex')
    streams.set(token, reader)
    streamOf.set(e.id, token)
    if (streams.size > STREAMS_MAX) streams.delete(/** @type {string} */ (streams.keys().next().value))
    keep(token, e.id)
    return { stream: token, name: e.name, size: reader.size }
  }

  // ---- editing: the bytes of a text file, and a new version of it
  /** The most a file the app edits can be: a text editor holds it whole. */
  const EDIT_MAX = 5 * 1024 * 1024

  /** The file's bytes for an editor, with the version they are (`hash`: what `write` takes as `base`). @param {unknown} key @param {unknown} entry */
  async function read (key, entry) {
    const e = await (await space(key)).get(id(entry))
    if (e.kind !== 'file' || !e.hash) throw error('INVALID_PARAMS', 'a folder has no bytes to read')
    if ((e.size ?? 0) > EDIT_MAX) throw error('TOO_LARGE', `larger than ${EDIT_MAX / 1048576} MiB: open it with another app`)
    const got = await open(key, entry) // held here, or fetched into the cache
    const bytes = await fs.promises.readFile(got.path)
    return { bytes, hash: e.hash, name: e.name, size: bytes.length }
  }

  /**
   * Saves an editor's text as the entry's next version. `base` is the `hash` `read` gave: another edit since is `CONFLICT` and
   * nothing is changed; none: overwrites (the history keeps what it replaced). Every save is a new file of the engine's own, written
   * under a temporary name and renamed (never a torn file); Windows cannot replace a file something has open, so the file of the
   * save before is removed after, if it can be. The person's own file, and a cache file other entries may share, are never touched.
   * Returns the new `hash`: the `base` of the next save.
   * @param {unknown} key @param {unknown} entry @param {unknown} bytes @param {unknown} base
   */
  async function write (key, entry, bytes, base) {
    const d = await space(key)
    if (!(bytes instanceof Uint8Array) || bytes.length > EDIT_MAX) throw error('INVALID_PARAMS', `bytes, at most ${EDIT_MAX / 1048576} MiB`)
    if (base !== undefined && base !== null && !str(base)) throw error('INVALID_PARAMS', 'the hash it started from')
    const e = await d.get(id(entry))
    if (e.kind !== 'file') throw error('INVALID_PARAMS', 'a folder has no bytes')
    const mine = path.join(dir, 'files', /** @type {string} */ (key)) + path.sep
    const before = e.holders.find((/** @type {{ path?: string | null }} */ h) => h.path?.startsWith(mine))?.path ?? null
    const home = path.join(mine, Date.now().toString(36) + '-' + copies++)
    await fs.promises.mkdir(home, { recursive: true })
    const target = path.join(home, 'content')
    await fs.promises.writeFile(target + '.part', bytes)
    await fs.promises.rename(target + '.part', target)
    try {
      await d.replace(e.id, target, base ? { base } : {})
    } catch (err) {
      await fs.promises.rm(home, { recursive: true, force: true })
      throw err
    }
    if (before) await fs.promises.rm(before, { force: true }).then(() => fs.promises.rmdir(path.dirname(before))).catch(() => {}) // the folder only if it is left empty
    return { hash: (await d.get(e.id)).hash }
  }

  // ---- co-editing: a live room per file (engine/live.js) carries the editors' messages, nothing is stored. Only what a
  // member who may write the file says is heard: the editor that saves writes what the others made, so a reader must not be one of them.
  /** @type {Set<(e: any) => void>} listeners of the 'collab' event */
  const collabs = new Set()
  /** @type {Map<string, () => void>} space/entry -> leaves its room */
  const roomsOf = new Map()
  /** @type {Map<string, { at: number, who: Set<string> }>} space/entry -> identities that may write it */
  const writersOf = new Map()
  /** @param {string} key @param {string} entry */
  const roomName = (key, entry) => 'f:' + b4a.toString(crypto.hash(b4a.from(key + '/' + entry)).subarray(0, 16), 'hex')
  /** @param {string} key @param {string} entry @returns {Promise<Set<string>>} */
  async function writers (key, entry) {
    const k = key + '/' + entry
    const known = writersOf.get(k)
    if (known && Date.now() - known.at < WRITERS_MS) return known.who
    const d = await space(key)
    const e = await d.get(entry)
    const who = new Set((await d.members(e.parent)).filter((/** @type {any} */ m) => !m.removed && !m.banned && m.write?.allowed !== false && m.role !== 'reader').map((/** @type {any} */ m) => m.identity))
    writersOf.set(k, { at: Date.now(), who })
    return who
  }
  /** Joins the room of a file's editors; what happens there comes as 'collab' events. @param {unknown} key @param {unknown} entry */
  async function collabJoin (key, entry) {
    const d = await space(key)
    const at = id(entry)
    const k = /** @type {string} */ (key) + '/' + at
    if (!roomsOf.has(k)) {
      const name = /** @type {string} */ (key)
      roomsOf.set(k, live.join(d.space, roomName(name, at), async (/** @type {any} */ e) => {
        const identity = e.identity ?? hg.space(name).peers().find((/** @type {{ device: string }} */ p) => p.device === e.device)?.identity ?? null
        if (!identity || !(await writers(name, at).catch(() => new Set())).has(identity)) return
        for (const f of collabs) f({ space: name, entry: at, ...e, identity })
      }))
    }
    return { device: hg.device.publicKey }
  }
  /** @param {unknown} key @param {unknown} entry */
  async function collabLeave (key, entry) {
    await space(key)
    const k = /** @type {string} */ (key) + '/' + id(entry)
    roomsOf.get(k)?.()
    roomsOf.delete(k)
    return true
  }
  /** @param {unknown} key @param {unknown} entry @param {unknown} bytes @param {unknown} to a device: one of the editors; none: all */
  async function collabSend (key, entry, bytes, to) {
    const d = await space(key)
    return live.send(d.space, roomName(/** @type {string} */ (key), id(entry)), bytes, str(to) ? { to } : null)
  }

  /** Verified bytes of a range of a transfer `view` started: for the shell, which answers the player's byte ranges with them. @param {unknown} token @param {unknown} offset @param {unknown} length */
  async function readStream (token, offset, length) {
    const s = str(token) ? streams.get(token) : undefined
    if (!s) throw error('NOT_FOUND', 'no such stream')
    for (const [entryId, t] of streamOf) if (t === token) keep(/** @type {string} */ (token), entryId)
    if (!Number.isInteger(offset) || !Number.isInteger(length) || /** @type {number} */ (offset) < 0 || /** @type {number} */ (length) < 0) throw error('INVALID_PARAMS', 'offset and length')
    return s.read(/** @type {number} */ (offset), Math.min(/** @type {number} */ (length), STREAM_READ_MAX))
  }

  /**
   * Copies entries (a folder with all under it) into a folder of a space, this one or another, a taken name getting a number;
   * `remove`: a move between spaces, the originals going to the bin (or removed) only when every copy was made. A copy
   * costs no bytes where this device holds the file: the new entry is added in place on the same file. What is not held
   * here is fetched first into the engine's own folder of the destination space, where it stays (the new entry's file).
   * One stop for the whole job: `cancel` of any of the ids ends it.
   * @param {unknown} key @param {unknown} ids @param {unknown} toKey @param {unknown} folder @param {boolean} remove
   */
  async function copyTo (key, ids, toKey, folder, remove) {
    const from = await space(key)
    const to = await space(toKey)
    if (!Array.isArray(ids) || !ids.length || ids.length > DROP_MAX || !ids.every(str)) throw error('INVALID_PARAMS', `${remove ? 'move' : 'copy'} takes 1 to ${DROP_MAX} ids`)
    const parent = folderOf(toKey, folder)
    const stop = stopper()
    /** @type {Job} */
    const job = { space: /** @type {string} */ (key), id: (remove ? 'move-' : 'copy-') + Date.now().toString(36) + '-' + copies++, kind: remove ? 'move' : 'copy', to: to.name ?? '', at: 0, done: 0, size: 0, files: 0, count: ids.length, stop }
    fetching.set(job.id, { stop, done: Promise.resolve({ path: '' }) })
    /** @type {Map<string, Set<string>>} */
    const used = new Map()
    /** @param {string} into @param {string} wanted */
    const freeName = async (into, wanted) => {
      let names = used.get(into)
      if (!names) {
        names = new Set()
        for (let after = /** @type {string | undefined} */ (undefined); ;) {
          const r = await to.list(into, { after, limit: PAGE_MAX })
          for (const e of r.items) names.add(e.name)
          if (r.items.length < PAGE_MAX) break
          after = r.items[r.items.length - 1].id
        }
        used.set(into, names)
      }
      let name = wanted
      for (let n = 2; names.has(name); n++) name = wanted.replace(/(\.[^.]*)?$/, ` ${n}$1`)
      names.add(name)
      return name
    }
    /** @param {any} e @param {string} into @returns {Promise<any>} */
    const place = async (e, into) => {
      if (stop.signal.aborted) throw error('CANCELLED', 'cancelled')
      const name = await freeName(into, e.name)
      if (e.kind === 'folder') {
        const made = await to.mkdir(name, { parent: into })
        for (let after = /** @type {string | undefined} */ (undefined); ;) {
          const r = await from.list(e.id, { after, limit: PAGE_MAX })
          for (const child of r.items) await place(child, made.id)
          if (r.items.length < PAGE_MAX) break
          after = r.items[r.items.length - 1].id
        }
        return made
      }
      let at = e.holders.find((/** @type {{ path?: string }} */ h) => h.path)?.path
      const home = path.join(dir, 'files', /** @type {string} */ (toKey), Date.now().toString(36) + '-' + copies++)
      if (!at) {
        await fs.promises.mkdir(home, { recursive: true })
        at = (await from.fetch(e.id, path.join(home, 'content'), { signal: /** @type {AbortSignal} */ (/** @type {unknown} */ (stop.signal)) })).path
      }
      try {
        return await to.add(at, { parent: into, name })
      } catch (err) {
        if (/** @type {{ code?: string }} */ (err).code !== 'EXISTS') throw err // a file inside a linked folder is an entry already: a copy of it is a new file
        await fs.promises.mkdir(home, { recursive: true })
        await fs.promises.copyFile(at, path.join(home, 'content'), fs.constants.COPYFILE_EXCL)
        return to.add(path.join(home, 'content'), { parent: into, name })
      }
    }
    const done = (async () => {
      const made = []
      for (const i of ids) {
        const e = await from.get(i)
        tell(job, 'place', e.name, 0, 0, true)
        made.push(await place(e, parent))
        job.files++
      }
      if (remove) for (const i of ids) await from.remove(i)
      return made
    })().finally(() => {
      for (const i of ids) if (fetching.get(i)?.stop === stop) fetching.delete(i)
      fetching.delete(job.id)
      tell(job, 'done', '', 0, 0, true)
    })
    done.catch(() => {})
    for (const i of ids) if (!fetching.has(i)) fetching.set(i, { stop, done: /** @type {Promise<any>} */ (done) })
    return done
  }

  /** @param {unknown} key @param {unknown} entry */
  async function reveal (key, entry) {
    const e = await (await space(key)).get(id(entry))
    const here = e.holders.find((h) => h.path)?.path
    if (!here) throw error('NOT_AVAILABLE', 'not on this device')
    return { path: here }
  }

  /**
   * Each file is added where it lies (no copy; only a file inside a linked folder is copied into the engine's folder of
   * this space first). A folder becomes entries (not a linked folder).
   * @param {unknown} key @param {unknown} folder @param {unknown} paths
   */
  async function drop (key, folder, paths) {
    const d = await space(key)
    const parent = folderOf(key, folder)
    if (!Array.isArray(paths) || !paths.length || paths.length > DROP_MAX || !paths.every((p) => str(p) && path.isAbsolute(p))) throw error('INVALID_PARAMS', `drop takes 1 to ${DROP_MAX} paths`)
    const out = []
    /** @type {Map<string, Set<string>>} */
    const used = new Map()
    // The job's id is what `cancel` takes: the copy stops between chunks, what was added stays.
    /** @type {Job} */
    const job = { space: /** @type {string} */ (key), id: 'import-' + Date.now().toString(36) + '-' + copies++, kind: 'import', to: d.name ?? '', at: 0, done: 0, size: 0, files: 0, count: 0, stop: stopper() }
    fetching.set(job.id, { stop: job.stop, done: Promise.resolve({ path: '' }) })
    try {
      for (const p of paths) await measure(path.resolve(p), job)
      for (const p of paths) out.push(await ingest(d, /** @type {string} */ (key), parent, path.resolve(p), used, job))
      tell(job, 'announce', '', 0, 0, true)
      await announce(d, /** @type {string} */ (key))
    } finally {
      fetching.delete(job.id)
      tell(job, 'done', '', 0, 0, true)
    }
    return out
  }

  /** The bytes and files a job will copy, so the overall bar has its end. @param {string} src @param {{ size: number, count: number }} job */
  async function measure (src, job) {
    const st = await fs.promises.stat(src).catch(() => null)
    if (st?.isFile()) { job.size += st.size; job.count++ } else if (st?.isDirectory()) {
      for (const e of await fs.promises.readdir(src, { withFileTypes: true })) if (e.isFile() || e.isDirectory()) await measure(path.join(src, e.name), job)
    }
  }

  /** @typedef {{ space: string, id: string, kind: 'import' | 'download' | 'copy' | 'move' | 'revert', to: string, at: number, done: number, size: number, files: number, count: number, stop: Stop }} Job */
  // `all` is the whole job's bytes and files; `done` and `size` are the current file's, for the phase named. `kind` and `to`
  // (the destination space's name, for what is added, copied or moved into one) are what the page says the job is.
  /** @param {Job} job @param {'copy' | 'hash' | 'announce' | 'revert' | 'download' | 'place' | 'done'} phase @param {string} name @param {number} done @param {number} size @param {boolean} [force] */
  function tell (job, phase, name, done, size, force) {
    const now = Date.now()
    if (!force && now - job.at < TELL_MS) return
    job.at = now
    const e = { space: job.space, id: job.id, kind: job.kind, to: job.to, phase, path: name, done, size, all: { done: job.done, size: job.size, files: job.files, count: job.count } }
    for (const fn of importing) fn(e)
  }

  // A copy that reports as it goes: copyFile is one call with nothing to show.
  /** @param {string} src @param {string} to @param {Job} job @param {string} name @param {number} size */
  async function copy (src, to, job, name, size) {
    const from = await fs.promises.open(src, 'r')
    try {
      const into = await fs.promises.open(to, 'wx')
      try {
        const buf = new Uint8Array(COPY_CHUNK)
        let at = 0
        tell(job, 'copy', name, 0, size, true)
        for (;;) {
          if (job.stop.signal.aborted) throw error('CANCELLED', 'cancelled')
          const { bytesRead } = await from.read(buf, 0, buf.length, at)
          if (!bytesRead) break
          await into.write(buf, 0, bytesRead, at)
          at += bytesRead
          job.done += bytesRead
          tell(job, 'copy', name, at, size)
        }
        tell(job, 'copy', name, at, size, true)
      } finally { await into.close() }
    } finally { await from.close() }
  }

  // SwarmFS's `add` takes a name that is there as the same file again (it would replace it), so the free name is found here.
  /** @param {any} d @param {string} key @param {string} parent @param {string} src @param {Map<string, Set<string>>} used @param {Job} job @returns {Promise<any>} */
  async function ingest (d, key, parent, src, used, job) {
    const st = await fs.promises.stat(src).catch(() => null)
    if (!st) throw error('NOT_FOUND', 'no such file')
    if (!st.isDirectory() && !st.isFile()) throw error('INVALID_PARAMS', 'not a file or a folder')
    let names = used.get(parent)
    if (!names) {
      names = new Set()
      for (let after = /** @type {string | undefined} */ (undefined); ;) {
        /** @type {{ items: Array<{ id: string, name: string }> }} */
        const r = await d.list(parent, { after, limit: PAGE_MAX })
        for (const e of r.items) names.add(e.name)
        if (r.items.length < PAGE_MAX) break
        after = r.items[r.items.length - 1].id
      }
      used.set(parent, names)
    }
    const base = path.basename(src)
    let name = base
    for (let n = 2; names.has(name); n++) name = base.replace(/(\.[^.]*)?$/, ` ${n}$1`)
    names.add(name)
    if (st.isDirectory()) {
      const made = await d.mkdir(name, { parent })
      for (const e of await fs.promises.readdir(src, { withFileTypes: true })) { // links are not followed
        if (e.isFile() || e.isDirectory()) await ingest(d, key, made.id, path.join(src, e.name), used, job)
      }
      return made
    }
    if (job.stop.signal.aborted) throw error('CANCELLED', 'cancelled')
    // Held where it lies: no second copy of the bytes. The person's own file is only read; if it is edited later,
    // SwarmFS serves it again once rescanned.
    try {
      tell(job, 'hash', name, 0, st.size, true)
      const added = await d.add(src, { parent, signal: job.stop.signal, ...(name === base ? {} : { name }) }) // Cancel is heard in the middle of a big file
      job.done += st.size
      job.files++
      return added
    } catch (err) {
      if (/** @type {{ code?: string }} */ (err).code !== 'EXISTS') throw err // a file inside a linked folder is an entry already: copied out, it is a new one
    }
    const home = path.join(dir, 'files', key, Date.now().toString(36) + '-' + copies++)
    await fs.promises.mkdir(home, { recursive: true })
    const at = path.join(home, name)
    try {
      await copy(src, at, job, name, st.size)
      tell(job, 'hash', name, 0, st.size, true)
      return await d.add(at, { parent })
    } catch (err) {
      await fs.promises.rm(home, { recursive: true, force: true }).catch(() => {}) // a cancelled copy is no file
      throw err
    } finally { job.files++ }
  }

  /** @param {unknown} key */
  async function swarm (key) {
    const d = await space(key)
    const own = await sfs.devices()
    const away = new Set(hg.space(/** @type {string} */ (key)).peers().map((p) => p.device).filter((p) => !own.some((o) => o.publicKey === p)))
    let seen = 0
    let ok = 0
    // shortcut: the first SWARM_FILES files in tree order; a summary from SwarmFS would be cheaper (spec 038)
    for (const queue = [d.top]; queue.length && seen < SWARM_FILES;) {
      const at = /** @type {string} */ (queue.shift())
      for (let after = /** @type {string | undefined} */ (undefined); ;) {
        const r = await d.list(at, { after, limit: 100 })
        for (const e of r.items) {
          if (e.kind === 'folder') queue.push(e.id)
          else { seen++; if (e.holders.some((h) => h.path || h.online)) ok++ }
        }
        if (r.items.length < 100) break
        after = r.items[r.items.length - 1].id
      }
    }
    return { devices: own.length + away.size, online: own.filter((o) => o.online).length + away.size, available: seen ? Math.round(100 * ok / seen) : 100 }
  }

  /** @param {unknown} limit */
  async function recent (limit) {
    const n = Math.min(50, Number.isInteger(limit) && /** @type {number} */ (limit) > 0 ? /** @type {number} */ (limit) : 8)
    /** @type {Array<{ space: string, spaceName: string, id: string, mtime: number }>} */
    const found = []
    for (const s of await spaces()) {
      const { items } = await hg.space(s.key).query('file').latest(n)
      for (const r of /** @type {any[]} */ (items)) if (r.parent !== BIN && r.content) found.push({ space: s.key, spaceName: s.name, id: r.id, mtime: r.mtime ?? 0 })
    }
    found.sort((x, y) => y.mtime - x.mtime)
    const out = []
    for (const f of found.slice(0, n)) out.push({ space: f.space, spaceName: f.spaceName, entry: await sfs.space(f.space).get(f.id) })
    return out
  }

  // The person's own marks (SwarmFS's personal space: every device of theirs), newest first, of the files spaces shown here.
  async function starred() {
    const names = new Map((await spaces()).map((s) => [s.key, s.name]))
    return (await sfs.starred()).filter((s) => names.has(s.space)).map((s) => ({ space: s.space, spaceName: /** @type {string} */ (names.get(s.space)), entry: s.entry }))
  }

  async function storage () {
    const { free, total } = await freeSpace(dir)
    return { free, total, held: /** @type {any} */ (await seed('seed.status', {})).used.total }
  }

  async function trash () {
    const here = new Set((await links()).map((l) => l.path))
    return (await sfs.trash()).filter((t) => here.has(t.folder))
  }

  // With a folder each person also says whether they write there and where that comes from; roles stay per space.
  /** @param {unknown} key @param {unknown} folder */
  async function members (key, folder) {
    const d = await space(key)
    const own = (await sfs.devices()).length
    const peers = hg.space(/** @type {string} */ (key)).peers()
    return (await d.members(str(folder) ? folder : undefined)).filter((m) => !m.removed && !m.banned).map((m) => ({
      identity: m.identity, name: m.name ?? '', role: m.role, you: m.you, online: m.online, ...(m.write ? { write: m.write } : {}),
      devices: m.you ? own : Math.max(1, new Set(peers.filter((p) => p.identity === m.identity).map((p) => p.device)).size)
    }))
  }

  /** A folder rule from a page: checked here, the roles and the keys again by the drive. @param {any} o */
  function ruleOf (o) {
    if (!o || typeof o !== 'object') fail('a rule: { minRole?, members? }')
    if (o.minRole != null && (typeof o.minRole !== 'string' || !o.minRole)) fail('minRole to be a role name')
    if (o.members !== undefined && (!Array.isArray(o.members) || o.members.length > PAGE_MAX || !o.members.every((/** @type {any} */ m) => m && KEY.test(m.identity) && typeof m.write === 'boolean'))) fail('members as [{ identity, write }]')
    return { minRole: o.minRole ?? undefined, members: o.members }
  }

  // No version: out of the bin. A version (from `history`): that content written back, fetched first from an online holder;
  // `cancel(id)` stops the fetch.
  /** @param {unknown} key @param {unknown} entry @param {unknown} version @param {any} o */
  async function restore (key, entry, version, o) {
    const d = await space(key)
    const at = id(entry)
    const folder = str(o?.folder) ? o.folder : undefined
    if (version === undefined || version === null) return d.restore(at, undefined, folder ? { folder } : undefined)
    if (!Number.isInteger(version) || /** @type {number} */ (version) < 1) fail('a version number')
    const stop = stopper()
    const done = d.restore(at, /** @type {number} */ (version), { signal: /** @type {AbortSignal} */ (/** @type {unknown} */ (stop.signal)) }).finally(() => { if (fetching.get(at)?.stop === stop) fetching.delete(at) })
    done.catch(() => {})
    fetching.set(at, { stop, done: /** @type {Promise<any>} */ (done) })
    return done
  }

  /** @param {unknown} key @param {unknown} entry @param {any} o */
  async function history (key, entry, o) {
    const d = await space(key)
    if (o?.author !== undefined && o.author !== null) identity(o.author)
    const at = id(entry)
    const opts = { author: o?.author ?? undefined, ...page(o) }
    if (at !== d.top) return d.history(at, opts)
    // shortcut: SwarmFS's history fails on the top itself ("Not a record id"), so this merges its entries' own, the
    // first PAGE_MAX versions of each; drop it when SwarmFS takes the top
    /** @type {any[]} */
    const all = []
    for (let after = /** @type {string | undefined} */ (undefined); ;) {
      const r = await d.list(d.top, { after, limit: PAGE_MAX })
      for (const e of r.items) all.push(...(await d.history(e.id, { author: opts.author, limit: PAGE_MAX })).items)
      if (r.items.length < PAGE_MAX) break
      after = r.items[r.items.length - 1].id
    }
    all.sort((x, y) => y.time - x.time || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0) || y.version - x.version)
    const at2 = (/** @type {any} */ c) => `${c.time}:${c.id}:${c.version}`
    const from = opts.after ? all.findIndex((c) => at2(c) === opts.after) + 1 : 0
    if (opts.after && !from) throw error('INVALID_PARAMS', 'after: not the next of a page of this list')
    const items = all.slice(from, from + opts.limit)
    return { items, next: from + opts.limit < all.length ? at2(items[items.length - 1]) : null }
  }

  // SwarmFS tells nothing while it works, so the job's events are its start and its end; `cancel` of the job's id aborts.
  /** @param {unknown} key @param {unknown} folder @param {unknown} asOf */
  async function revertFolder (key, folder, asOf) {
    const d = await space(key)
    const at = folderOf(key, folder)
    if (typeof asOf !== 'number' || !Number.isFinite(asOf) || asOf <= 0) fail('a time in ms')
    /** @type {Job} */
    const job = { space: /** @type {string} */ (key), id: 'revert-' + Date.now().toString(36) + '-' + copies++, kind: 'revert', to: '', at: 0, done: 0, size: 0, files: 0, count: 0, stop: stopper() }
    fetching.set(job.id, { stop: job.stop, done: Promise.resolve({ path: '' }) })
    try {
      tell(job, 'revert', at === d.top ? d.name : (await d.get(at)).name, 0, 0, true)
      return await d.revertFolder(at, asOf, { signal: /** @type {AbortSignal} */ (/** @type {unknown} */ (job.stop.signal)) })
    } finally {
      fetching.delete(job.id)
      tell(job, 'done', '', 0, 0, true)
    }
  }

  /** @param {unknown} key @param {any} o */
  async function invite (key, o) {
    const d = await space(key)
    if (o?.role !== undefined && o.role !== 'editor' && o.role !== 'reader') throw error('INVALID_PARAMS', 'an invite is for an editor or a reader')
    return d.invite({ role: o?.role, uses: Number.isInteger(o?.uses) && o.uses > 0 ? o.uses : undefined, expires: Number.isFinite(o?.expires) ? o.expires : undefined })
  }

  /** @param {unknown} key @param {unknown} who @param {unknown} role */
  async function setRole (key, who, role) {
    if (!ROLES.includes(/** @type {string} */ (role))) throw error('INVALID_PARAMS', 'a role is ' + ROLES.join(', '))
    await (await space(key)).setRole(identity(who), /** @type {'admin' | 'trusted' | 'editor' | 'reader'} */ (role))
    return true
  }

  async function links () {
    /** @type {any[]} */
    const out = []
    for (const l of await sfs.links()) if (await isFiles(l.space)) out.push(l)
    return out
  }

  /** The link the page names by the path `links()` gave it: only a lookup, never a path to use. @param {unknown} p */
  async function linked (p) {
    const l = str(p) && (await links()).find((x) => x.path === p)
    if (!l) throw error('NOT_FOUND', 'no such linked folder')
    return l
  }

  // The folder is the shell's dialog's.
  /** @param {unknown} key @param {unknown} folder @param {unknown} picked */
  async function link (key, folder, picked) {
    const d = await space(key)
    if (!str(picked) || !path.isAbsolute(picked)) throw error('INVALID_PARAMS', 'link needs a folder the shell picked')
    const full = path.resolve(picked)
    await sfs._overlaps(full) // EXISTS: inside a synced folder
    await d.link(folderOf(key, folder), full)
    return (await sfs.links()).find((l) => l.path === full) ?? { path: full, space: d.key, folder, mode: 'all', paused: null }
  }

  /** @param {unknown} p @param {unknown} text */
  async function setIgnore (p, text) {
    if (typeof text !== 'string' || text.length > IGNORE_MAX) throw error('INVALID_PARAMS', `rules are text of at most ${IGNORE_MAX} characters`)
    await fs.promises.writeFile(path.join((await linked(p)).path, IGNORE), text)
    return true
  }

  async function settings () {
    return { deviceName: mine.deviceName || (await sfs.devices()).find((x) => x.current)?.name || '', minFree: await floor(dir, /** @type {{ minFree?: number }} */ (sfs).minFree), showHoldings: mine.showHoldings !== false }
  }

  /** @param {any} patch */
  async function setSettings (patch) {
    if (!patch || typeof patch !== 'object') fail('{ deviceName?, minFree?, showHoldings? }')
    const next = { ...mine }
    if (patch.deviceName !== undefined) {
      if (typeof patch.deviceName !== 'string' || !patch.deviceName.trim() || patch.deviceName.length > NAME_MAX) throw error('INVALID_NAME', `a device's name is 1 to ${NAME_MAX} characters`)
      next.deviceName = patch.deviceName.trim()
    }
    if (patch.minFree !== undefined) {
      if (typeof patch.minFree !== 'number' || !(patch.minFree >= 0)) throw error('INVALID_PARAMS', 'minFree is a number of bytes')
      next.minFree = patch.minFree
    }
    if (patch.showHoldings !== undefined) {
      if (typeof patch.showHoldings !== 'boolean') throw error('INVALID_PARAMS', 'showHoldings is true or false')
      next.showHoldings = patch.showHoldings
    }
    await fs.promises.writeFile(SETTINGS, JSON.stringify(next))
    mine = next
    if (patch.showHoldings !== undefined) {
      for (const k of known) await sfs.space(k).showHoldings(patch.showHoldings).catch(() => {})
      shown.clear()
      if (patch.showHoldings) for (const k of known) shown.add(k)
    }
    if (next.minFree !== undefined) /** @type {{ minFree?: number }} */ (sfs).minFree = next.minFree
    return settings()
  }

  async function devices () {
    return (await sfs.devices()).map((x) => ({ id: x.publicKey, name: (x.current && mine.deviceName) || x.name || '', current: !!x.current, online: !!x.online }))
  }

  // The seed.* calls, for the spaces listed here only.
  /** @param {string} method @param {any} a @param {any} b @param {any} c */
  async function seedCall (method, a, b, c) {
    const p = { 'seed.status': { files: a?.files === true }, 'seed.setMode': { space: a, mode: b }, 'seed.setCap': { space: a, bytes: b }, 'seed.setPriority': { space: a, id: b, level: c }, 'seed.pin': { space: a, id: b }, 'seed.unpin': { space: a, id: b } }[method]
    if (!p) throw error('UNKNOWN_METHOD', 'no files.' + method)
    if (method !== 'seed.status' && !(method === 'seed.setCap' && a === null)) await space(a)
    const r = await seed(method, p)
    if (method === 'seed.pin') await announce(await space(a), a)
    if (method !== 'seed.status') return r
    const status = /** @type {any} */ (r)
    const mineOnly = []
    for (const s of status.spaces) if (s.kind === 'files' && await isFiles(s.key)) mineOnly.push(s)
    return { ...status, spaces: mineOnly }
  }

  /**
   * A page's files.on: the SwarmFS events of the listed spaces.
   * @param {string} event
   * @param {(data: unknown) => void} fn
   * @returns {() => void}
   */
  function on (event, fn) {
    if (!EVENTS.includes(event)) throw error('INVALID_PARAMS', 'files events are ' + EVENTS.join(', '))
    /** @type {Array<() => void>} */
    const stops = []
    /** @param {string} key */
    const mineKey = (key) => known.has(key)
    /** @param {any} e */
    const onSync = (e) => {
      if (event === 'progress') { if (e.action === 'fetching' && e.id && mineKey(e.space)) fn({ space: e.space, id: e.id, path: e.path, done: e.done, size: e.size }) } else if (!e.space || mineKey(e.space)) fn(e)
    }
    if (event === 'sync' || event === 'progress') { sfs.on('sync', onSync); stops.push(() => sfs.off('sync', onSync)) }
    if (event === 'progress') {
      /** @param {any} e */
      const f = (e) => fn(e)
      importing.add(f); stops.push(() => importing.delete(f))
    }
    if (event === 'bandwidth') {
      meters.add(fn); stops.push(() => { meters.delete(fn); if (!meters.size) { clearInterval(meter); meter = null } })
      if (!meter) {
        tick = { ...tick, at: Date.now(), up: sfs.transfer.traffic.up, down: sfs.transfer.traffic.down }
        meter = setInterval(() => { sample(); const b = bandwidth(); for (const f of meters) f(b) }, METER_MS)
        meter.unref?.() // a meter alone does not keep the engine running
      }
    }
    if (event === 'members') {
      /** @param {any} e */
      const f = (e) => { if (mineKey(e.space)) fn(e) }
      sfs.on('members', f); stops.push(() => sfs.off('members', f))
    }
    if (event === 'collab') { collabs.add(fn); stops.push(() => { collabs.delete(fn); if (!collabs.size) { for (const leave of roomsOf.values()) leave(); roomsOf.clear() } }) } // the page is gone: so are its editors
    if (event === 'spaces') { const f = () => fn({}); sfs.on('spaces', f); stops.push(() => sfs.off('spaces', f)) }
    if (event === 'seed') {
      /** @param {any} e */
      const f = (e) => { if (!e.space || mineKey(e.space)) fn(e) }
      sfs.on('seed', f)
      stops.push(() => sfs.off('seed', f))
    }
    if (event === 'change') {
      /** @type {Map<string, () => void>} */
      const hooked = new Map()
      const hook = async () => {
        for (const { key } of hg.spaces()) {
          if (hooked.has(key) || !(await isFiles(key))) continue
          const d = sfs.space(key)
          const f = () => fn({ space: key })
          d.on('change', f)
          hooked.set(key, () => d.off('change', f))
        }
      }
      hook().catch(() => {})
      const again = () => { hook().catch(() => {}) }
      sfs.on('spaces', again)
      stops.push(() => { sfs.off('spaces', again); for (const off of hooked.values()) off() })
    }
    if (event === 'sync' || event === 'progress' || event === 'members' || event === 'seed') void spaces().catch(() => {}) // fills `known`
    return () => { for (const s of stops) s() }
  }

  /** Bytes through swarmwire since the engine started; the rates are over the last interval of the meter. */
  function bandwidth () {
    const { up, down } = sfs.transfer.traffic
    const limit = sfs.transfer.upload.rate || null
    if (meter) return { up, down, upRate: tick.upRate, downRate: tick.downRate, limit }
    const s = sample()
    return { up, down, upRate: s.upRate, downRate: s.downRate, limit }
  }

  function sample () {
    const { up, down } = sfs.transfer.traffic
    const now = Date.now()
    const secs = Math.max((now - tick.at) / 1000, 0.001)
    tick = { at: now, up, down, upRate: Math.round((up - tick.up) / secs), downRate: Math.round((down - tick.down) / secs) }
    return tick
  }

  function close () {
    clearInterval(meter)
    meter = null
    for (const { stop } of fetching.values()) stop.abort()
  }

  return { start, call, on, close }
}
