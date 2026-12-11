// The pure part of the file manager: no DOM, no adapter state. Unit-tested (test/files.test.js).

/**
 * @typedef {{ device: string, identity?: string, name: string, online: boolean, path?: string }} Holder
 * @typedef {{ identity: string, name: string }} Person
 * @typedef {{ id: string, kind: 'folder' | 'file', name: string, parent: string, size: number | null, hash?: string,
 *   mtime: number | null, by: Person | null, holders: Holder[] }} Entry
 * @typedef {'name' | 'size' | 'mtime'} SortKey
 * @typedef {'all' | 'device' | 'unavailable'} Filter
 * @typedef {{ aborted: boolean }} Stop an AbortSignal fits
 */

export const PAGE = 100

// a shared collator: String.localeCompare builds one per call, ten times slower on a long list
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const compareNames = (/** @type {string} */ a, /** @type {string} */ b) => collator.compare(a, b)

/**
 * Where a file's bytes are: here, at an online holder, or nowhere reachable right now.
 * @param {Entry} e @returns {'folder' | 'device' | 'online' | 'unavailable'}
 */
export function availability (e) {
  if (e.kind === 'folder') return 'folder'
  if (e.holders.some((h) => h.path)) return 'device'
  return e.holders.some((h) => h.online) ? 'online' : 'unavailable'
}

/**
 * Folders first, always; then by `key`. `dir` 1 ascending, -1 descending; names compare as a person reads them.
 * @param {Entry[]} items @param {SortKey} key @param {1 | -1} [dir] @returns {Entry[]}
 */
export function sortEntries (items, key, dir = 1) {
  /** @param {Entry} a @param {Entry} b */
  const cmp = (a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
    const by = key === 'name' ? 0 : (key === 'size' ? (a.size ?? 0) - (b.size ?? 0) : (a.mtime ?? 0) - (b.mtime ?? 0))
    const byName = compareNames(a.name, b.name)
    return by ? by * dir : byName * (key === 'name' ? dir : 1)
  }
  return items.slice().sort(cmp)
}

/**
 * Folders stay under every filter: whether a folder is held is its files' business.
 * @param {Entry[]} items @param {Filter} filter
 */
export function filterEntries (items, filter) {
  if (filter === 'all') return items
  return items.filter((e) => e.kind === 'folder' || (filter === 'device' ? availability(e) === 'device' : availability(e) === 'unavailable'))
}

/**
 * The rows to draw for a scroll position: a window of items plus the spacers that give the scroll its height.
 * @param {number} count items @param {number} perRow items in a row (1 in a list) @param {number} rowH
 * @param {number} top scrollTop @param {number} height the viewport's @param {number} [over] rows kept above and below
 */
export function windowRows (count, perRow, rowH, top, height, over = 4) {
  const rows = Math.ceil(count / perRow)
  const first = Math.min(rows, Math.max(0, Math.floor(top / rowH) - over))
  const last = Math.max(first, Math.min(rows, Math.ceil((top + height) / rowH) + over))
  return { start: first * perRow, end: Math.min(count, last * perRow), before: first * rowH, after: (rows - last) * rowH }
}

/**
 * Looks for names in a space, folder by folder: no index, a walk of `list`. `onHit` hears each match as it is found.
 * @param {(folder: string, o: { after?: string, limit?: number }) => Promise<{ items: Entry[], complete: boolean }>} list
 * @param {string} top
 * @param {string} query
 * @param {{ stop?: Stop, onHit?: (e: Entry, path: string[]) => void, onStep?: (checked: number) => void, max?: number }} [o]
 * @returns {Promise<{ hits: Array<{ entry: Entry, path: string[] }>, checked: number, complete: boolean, stopped: boolean }>}
 */
export async function search (list, top, query, { stop, onHit, onStep, max = 200 } = {}) {
  const q = query.trim().toLowerCase()
  /** @type {Array<{ entry: Entry, path: string[] }>} */
  const hits = []
  let checked = 0
  let complete = true
  if (!q) return { hits, checked, complete, stopped: false }
  /** @type {Array<{ id: string, path: string[] }>} */
  const queue = [{ id: top, path: [] }]
  while (queue.length) {
    const at = /** @type {{ id: string, path: string[] }} */ (queue.shift())
    /** @type {string | undefined} */
    let after
    for (;;) {
      if (stop?.aborted) return { hits, checked, complete, stopped: true }
      const page = await list(at.id, { after, limit: PAGE })
      for (const e of page.items) {
        checked++
        if (e.name.toLowerCase().includes(q)) {
          hits.push({ entry: e, path: at.path })
          onHit?.(e, at.path)
          if (hits.length >= max) return { hits, checked, complete, stopped: false }
        }
        if (e.kind === 'folder') queue.push({ id: e.id, path: [...at.path, e.name] })
      }
      onStep?.(checked)
      if (stop?.aborted) return { hits, checked, complete, stopped: true }
      if (!page.complete) complete = false
      if (page.items.length < PAGE) break
      after = page.items[page.items.length - 1].id
    }
  }
  return { hits, checked, complete, stopped: false }
}

/** @param {number | null} n bytes */
export function sizeText (n) {
  if (n == null) return ''
  if (n < 1000) return n + ' B'
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n
  let i = -1
  do { v /= 1000; i++ } while (v >= 1000 && i < units.length - 1)
  return (v >= 100 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)) + ' ' + units[i]
}

/**
 * "12 min ago", "Today, 09:18", "Yesterday", "Mon, 16:42", "Oct 24", "Oct 24, 2023".
 * @param {number | null} ms @param {number} [now]
 */
export function timeText (ms, now = Date.now()) {
  if (ms == null) return ''
  const d = new Date(ms)
  const n = new Date(now)
  const day = (/** @type {Date} */ x) => Math.floor((x.getTime() - x.getTimezoneOffset() * 60000) / 86400000)
  const diff = day(n) - day(d)
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  if (now - ms < 60000) return 'just now'
  if (now - ms < 3600000) return Math.floor((now - ms) / 60000) + ' min ago'
  if (diff === 0) return 'Today, ' + hm
  if (diff === 1) return 'Yesterday'
  if (diff < 7) return d.toLocaleDateString('en', { weekday: 'short' }) + ', ' + hm
  const md = d.toLocaleDateString('en', { month: 'short', day: 'numeric' })
  return d.getFullYear() === n.getFullYear() ? md : md + ', ' + d.getFullYear()
}

/** Up to two letters for an avatar. @param {string} name */
export function initials (name) {
  const w = name.trim().split(/\s+/).filter(Boolean)
  return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] ?? '?').slice(0, 2)).toUpperCase()
}

/**
 * The icon a name gets, by its extension: shape tells types apart, never colour.
 * @param {string} name
 */
export function fileKind (name) {
  const ext = (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase()
  /** @type {Record<string, string[]>} */
  const kinds = {
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic', 'fig'],
    video: ['mp4', 'mov', 'mkv', 'webm', 'avi'],
    audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a'],
    archive: ['zip', 'tar', 'gz', '7z', 'rar'],
    code: ['js', 'mjs', 'ts', 'json', 'html', 'css', 'py', 'rs', 'go', 'sh'],
    doc: ['pdf', 'doc', 'docx', 'odt'],
    sheet: ['csv', 'xls', 'xlsx', 'ods'],
    text: ['txt', 'md', 'log']
  }
  return Object.keys(kinds).find((k) => kinds[k].includes(ext)) ?? 'file'
}

/**
 * What the viewer shows a file as, by its extension: only what Chromium shows or plays by itself, the same types the shell
 * answers for (shell/media.js).
 * @param {string} name
 * @returns {'image' | 'audio' | 'video' | 'text' | 'pdf' | null} text and pdf: the editors', not Chromium's
 */
export function viewKind (name) {
  const ext = (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase()
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'].includes(ext)) return 'image'
  if (['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'weba', 'm4b', 'mka', 'mpga'].includes(ext)) return 'audio'
  if (['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', '3gp', '3g2'].includes(ext)) return 'video'
  if (ext === 'pdf') return 'pdf'
  if (['txt', 'md', 'hmd', 'json', 'js', 'mjs', 'cjs', 'ts', 'css', 'html', 'htm', 'csv', 'tsv', 'xml', 'yml', 'yaml', 'toml', 'ini', 'log', 'sh', 'py', 'rs', 'go', 'c', 'h', 'cpp', 'java', 'sql'].includes(ext)) return 'text'
  return null
}

/**
 * A name a rename or a new folder may have: not empty, no slash, not "." or "..".
 * @param {string} name @returns {string | null} the problem
 */
export function nameError (name) {
  const n = name.trim()
  if (!n) return 'A name can\'t be empty.'
  if (/[/\\]/.test(n)) return 'A name can\'t hold a slash.'
  if (n === '.' || n === '..') return 'That name isn\'t allowed.'
  return null
}

/** A SwarmFS error: `code` as in its api.md (`NOT_FOUND`, `EXISTS`, `NOT_AVAILABLE`, `NOT_ALLOWED`, `CANCELLED`, `INVALID_NAME`...). */
export class ApiError extends Error {
  /** @param {string} code @param {string} [message] @param {string} [folder] `NOT_ALLOWED`: the folder whose rule refused */
  constructor (code, message, folder) {
    super(message ?? code)
    this.code = code
    if (folder) this.folder = folder
  }
}

/** Who a rule's `minRole` lets write, as a sentence start. @param {string | null} minRole */
export function whoText (minRole) {
  return minRole === 'admin' ? 'Only admins' : minRole === 'moderator' ? 'Only moderators and admins' : minRole ? 'Only members who can write' : 'Only some people'
}

/** @type {Map<string, { name: string, minRole: string | null }>} the rules the app has seen, by the folder they are set on: a refusal names the folder and the role from here */
export const knownRules = new Map()

/**
 * The code of an error: the mock's `ApiError`, or the plain `{ name, code, message }` the real `hyper.files` throws
 * (an Error crossing the context bridge keeps only its message).
 * @param {unknown} err
 */
export const codeOf = (err) => (err && typeof err === 'object' && 'code' in err ? String(err.code) : '')

/** What a person reads for an error. @param {unknown} err */
export function errorText (err) {
  const code = codeOf(err)
  const at = err && typeof err === 'object' && 'folder' in err && typeof err.folder === 'string' ? err.folder : null
  if (code === 'NOT_ALLOWED' && at) { const k = knownRules.get(at); return `${whoText(k?.minRole ?? null)} can change files ${k ? 'in ' + k.name : 'here'}.` }
  /** @type {Record<string, string>} */
  const text = {
    CONTENT_UNAVAILABLE: 'No device that holds this version is online.',
    NOT_AVAILABLE: 'Nobody who holds this is online right now. It will come when they do.',
    NOT_ALLOWED: 'You don\'t have the right to do that here.',
    EXISTS: 'Something with that name is already there.',
    INVALID_NAME: 'That name isn\'t allowed.',
    NOT_FOUND: 'It isn\'t there anymore.',
    MOVE_INTO_SELF: 'A folder can\'t move into itself.',
    CANCELLED: 'Cancelled.',
    NEEDS_CAP: 'Helping with rare files needs a budget: set one first.',
    INVITE_INVALID: 'That invite code doesn\'t work.',
    INVITE_EXPIRED: 'That invite has expired.'
  }
  return text[code] ?? (err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err))
}

/**
 * The conversations that match what was typed: names starting with it first, then names containing it.
 * @param {import('./api.js').Chat[]} chats @param {string} q @param {number} [max]
 */
export function matchChats (chats, q, max = 8) {
  const t = q.trim().toLowerCase()
  const at = (/** @type {import('./api.js').Chat} */ c) => c.name.toLowerCase().indexOf(t)
  return chats.filter((c) => at(c) >= 0).sort((x, y) => (at(x) > 0 ? 1 : 0) - (at(y) > 0 ? 1 : 0) || x.name.localeCompare(y.name)).slice(0, max)
}
