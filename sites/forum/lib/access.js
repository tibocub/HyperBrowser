// Who may post, and how much: every page reads the same records and reaches the same verdict (pure, no I/O).
// A modified page can still write, but the others never show it, and a moderator bans it.

const HOUR = 3600e3
const DAY = 24 * HOUR

/**
 * @typedef {'private' | 'apply' | 'public'} Mode
 * @typedef {{ mode: Mode, rate: number, windowMin: number, newDays: number, holdLinks: boolean, applyDelayH: number }} Access
 *   rate: posts a new person may make per window (0: no limit)
 * @typedef {{ access: Access, threads: Hyper.Record[], comments: Hyper.Record[], boards: Hyper.Record[], applications: Hyper.Record[],
 *   verdicts: Hyper.Record[], releases: Hyper.Record[], staff: Set<string> }} Ctx The records the verdicts come from.
 * @typedef {{ why: 'unapproved' | 'held' | 'limit' | 'slow', retryAt?: number }} Refusal
 * @typedef {{ state: 'none' | 'pending' | 'refused' | 'accepted', since?: number, until?: number, reason?: string }} Standing
 */

export const MODES = /** @type {const} */ (['private', 'apply', 'public'])
export const MODE_TEXT = { private: 'Private: only people with an invite', apply: 'Public to read: people apply to write', public: 'Public: anyone reads and posts' }
export const MODE_SHORT = { private: 'private', apply: 'public to read, apply to write', public: 'public' }
const OPEN = { rate: 10, windowMin: 60, newDays: 7, holdLinks: false, applyDelayH: 24 }

/** @param {boolean} isPublic */
export const defaults = (isPublic) => /** @type {Access} */ ({ mode: isPublic ? 'public' : 'private', ...OPEN, rate: isPublic ? OPEN.rate : 0 })

/** @param {Hyper.Record[]} list */
const latest = (list) => list.reduce((/** @type {Hyper.Record | null} */ a, r) => (!a || r.stamp > a.stamp ? r : a), null)

/**
 * The forum's settings: the newest `access` record, else the defaults of its kind.
 * @param {Hyper.Record[]} records
 * @param {boolean} isPublic whether the forum is public (its space)
 * @returns {Access}
 */
export function accessOf (records, isPublic) {
  const r = latest(records)
  const d = defaults(isPublic)
  if (!r) return d
  /** @param {unknown} v @param {number} dflt @param {number} min */
  const num = (v, dflt, min) => (Number.isFinite(v) && /** @type {number} */ (v) >= min ? Math.floor(/** @type {number} */ (v)) : dflt)
  return {
    mode: MODES.includes(r.mode) && (isPublic || r.mode === 'private') ? r.mode : d.mode, // a private space can't be open
    rate: num(r.rate, d.rate, 0),
    windowMin: num(r.windowMin, d.windowMin, 1),
    newDays: num(r.newDays, d.newDays, 0),
    holdLinks: !!r.holdLinks,
    applyDelayH: num(r.applyDelayH, d.applyDelayH, 0)
  }
}

/** @param {Ctx} c @param {string} who @param {number} [now] @returns {Standing} */
export function standing ({ access, applications, verdicts, staff }, who, now = Date.now()) {
  if (staff.has(who) || access.mode !== 'apply') return { state: 'accepted' }
  const v = latest(verdicts.filter((x) => x.who === who))
  if (v?.approve) return { state: 'accepted' }
  const until = v ? v.stamp + access.applyDelayH * HOUR : 0
  const a = latest(applications.filter((x) => x.author === who && (!v || (x.stamp > v.stamp && x.stamp >= until))))
  if (a) return { state: 'pending', since: a.stamp }
  if (v && now < until) return { state: 'refused', until, reason: v.reason || '' }
  return { state: 'none' }
}

/** @param {Ctx} c @returns {Array<{ who: string, text: string, stamp: number }>} the applications waiting for a verdict, oldest first */
export function queue (c, now = Date.now()) {
  const out = []
  for (const who of new Set(c.applications.map((a) => a.author))) {
    const s = standing(c, who, now)
    if (s.state === 'pending') out.push({ who, text: latest(c.applications.filter((a) => a.author === who))?.text || '', stamp: /** @type {number} */ (s.since) })
  }
  return out.sort((a, b) => a.stamp - b.stamp)
}

const LINK = /https?:\/\/|hyper:\/\/|\bhg:|\]\(/i
/** @param {Hyper.Record} r */
export const hasLink = (r) => LINK.test(String(r.title || '') + '\n' + String(r.text || ''))

/**
 * Which records a forum shows no one (but their author or a moderator, for a held one): for each, why.
 * `extra`: records not written yet, to ask what would happen to them.
 * @param {Ctx} c
 * @param {Hyper.Record[]} [extra]
 * @returns {Map<string, Refusal>}
 */
export function judge (c, extra = []) {
  /** @type {Map<string, Refusal>} */
  const out = new Map()
  const { access } = c
  if (access.mode === 'private') return out
  const boardOf = new Map(c.threads.map((t) => [t.id, t.board]))
  /** @param {Hyper.Record} r @returns {string | null} */
  const board = (r) => (r.type === 'thread' ? r.board : boardOf.get(r.thread) ?? null)
  const slowOf = new Map(c.boards.map((b) => [b.id, Number(b.slow) || 0]))
  const released = new Set(c.releases.map((r) => r.on))
  /** @type {Map<string, Hyper.Record[]>} */
  const byAuthor = new Map()
  for (const r of [...c.threads, ...c.comments, ...extra]) {
    if (c.staff.has(r.author)) continue
    byAuthor.set(r.author, [...(byAuthor.get(r.author) || []), r])
  }
  const window = access.windowMin * 60e3
  for (const [who, list] of byAuthor) {
    list.sort((a, b) => a.stamp - b.stamp || (a.id < b.id ? -1 : 1))
    const first = list[0].stamp
    const approved = access.mode !== 'apply' || standing(c, who).state === 'accepted'
    /** @type {Array<{ at: number, board: string | null }>} */
    const counted = []
    for (const r of list) {
      if (!approved) { out.set(r.id, { why: 'unapproved' }); continue }
      const isNew = r.stamp - first < access.newDays * DAY
      if (isNew && access.holdLinks && hasLink(r) && !released.has(r.id)) { out.set(r.id, { why: 'held' }); continue }
      const inWindow = counted.filter((x) => x.at > r.stamp - window)
      if (isNew && access.rate > 0 && inWindow.length >= access.rate) {
        out.set(r.id, { why: 'limit', retryAt: inWindow[inWindow.length - access.rate].at + window })
        continue
      }
      const b = board(r)
      const slow = (b && slowOf.get(b) || 0) * 1000
      const last = slow ? counted.filter((x) => x.board === b).at(-1) : null
      if (last && r.stamp - last.at < slow) { out.set(r.id, { why: 'slow', retryAt: last.at + slow }); continue }
      counted.push({ at: r.stamp, board: b })
    }
  }
  return out
}

/**
 * Whether `who` may post now in `board` (a thread, or a reply in that thread), and if not, why and when to retry.
 * @param {Ctx} c @param {string} who @param {{ type: 'thread' | 'comment', board?: string, thread?: string, text?: string, title?: string }} post
 * @returns {{ ok: true } | { ok: false, message: string, retryAt?: number }}
 */
export function check (c, who, post, now = Date.now()) {
  const probe = /** @type {Hyper.Record} */ ({ id: '~', author: who, stamp: now, ...post })
  const why = judge(c, [probe]).get('~')
  if (!why || why.why === 'held') return { ok: true }
  return { ok: false, retryAt: why.retryAt, message: refusalText(why, now) }
}

/** @param {Refusal} why */
export function refusalText (why, now = Date.now()) {
  if (why.why === 'unapproved') return 'You can read this forum, but to post you need to apply first: see Members.'
  const wait = why.retryAt ? ' You can post again ' + inTime(why.retryAt - now) + '.' : ''
  return (why.why === 'slow' ? 'This board is in slow mode: one post every so often.' : 'You are new here, so you can post only a few times each hour.') + wait
}

/** @param {number} ms */
export function inTime (ms) {
  const m = Math.max(1, Math.ceil(ms / 60e3))
  if (m < 60) return 'in ' + m + (m === 1 ? ' minute' : ' minutes')
  const h = Math.ceil(m / 60)
  return h < 48 ? 'in ' + h + (h === 1 ? ' hour' : ' hours') : 'in ' + Math.ceil(h / 24) + ' days'
}

/**
 * The page's lists: what the forum shows `me` (a held post stays visible to its author and to moderators).
 * @param {Map<string, Refusal>} refused @param {Hyper.Record[]} list @param {string} me @param {boolean} moderator
 */
export const shown = (refused, list, me, moderator) => list.filter((r) => {
  const why = refused.get(r.id)
  return !why || (why.why === 'held' && (moderator || r.author === me))
})
