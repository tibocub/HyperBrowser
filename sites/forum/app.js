import { forum, watch, people, LIMITS, MODERATORS, ADMINS, copiesLine, CHANGE_KEY, SECURE_TEXT, FORGET_TEXT, TRIM_TEXT, SUGGEST_SECURE, RENEW_WAITING, renewError, trimBefore } from './lib/forum.js'
import { summarize, sortThreads, tally, score, voteOf, nextVote, tree, visible, ago, boardTree, SORTS, addNew, pruneUnread, without } from './lib/view.js'
import { render as renderText, toStored, toDraft, plain, shortKey } from './lib/text.js'
import * as icon from './lib/icon.js'
import { accessOf, defaults, standing, queue, judge, shown as seen, inTime, MODES, MODE_TEXT, MODE_SHORT } from './lib/access.js'

/**
 * @typedef {Hyper.Record} R
 * @typedef {import('./lib/forum.js').State} State
 * @typedef {import('./lib/forum.js').News} News
 * @typedef {import('./lib/forum.js').Person} Person
 * @typedef {import('./lib/view.js').Tally} Tally
 * @typedef {import('./lib/view.js').Summary} Summary
 * @typedef {import('./lib/view.js').Row} Row
 * @typedef {Awaited<ReturnType<Hyper.Site['instances']['list']>>[number]} Forum One of this app's instances.
 * @typedef {Hyper.Follow & { id: string, popup: boolean }} Follow
 * @typedef {import('./lib/access.js').Mode} Mode
 * @typedef {import('./lib/access.js').Access} Access
 * @typedef {{ name: string, mode: Mode, link: string, error: string, busy: boolean }} JoinForm
 * @typedef {object} Draft What is being typed in a form, kept across redraws.
 * @property {string} text
 * @property {string} title
 * @property {{ [name: string]: string }} picks the mentions chosen: name -> key
 * @property {number} [caret]
 * @property {string} [draft]
 * @property {string} [parent]
 * @property {string} [order]
 * @property {string} [slow]
 * @property {boolean} [touched]
 * @typedef {{ on: string, count: number, reports: Array<{ id: string, by: string, reason: string, stamp: number }>, record?: R | null }} Report
 */

const app = /** @type {HTMLElement} */ (document.getElementById('app'))
const at = new URLSearchParams(location.search).get('instance')
// in Hyperscape only (start() checks): the forum shown, and the site API of the app itself
const hyper = /** @type {Hyper.Place} */ (window.hyper && at ? window.hyper.instance(at) : null)
const site = /** @type {Hyper.Site} */ (window.hyper)
/** @type {Record<string, string>} */
const SORT_LABELS = { activity: 'Activity', newest: 'Newest', top: 'Top', lively: 'Lively' }

// set by start() before any draw
let f = /** @type {ReturnType<typeof forum>} */ (/** @type {unknown} */ (null))
let me = /** @type {Awaited<ReturnType<ReturnType<typeof forum>['me']>>} */ (/** @type {unknown} */ (null))
/** @type {{ sort?: string, cursor?: News['cursor'], unread?: News['unread'], mentions?: number, panel?: string, [name: string]: unknown }} */
let mine = {}
/** @type {State} */
const empty = { complete: {}, boards: [], threads: [], comments: [], votes: [], profiles: [], avatars: [], access: [], applications: [], verdicts: [], releases: [] }
/** @type {State} everything the forum holds */
let raw = empty
/** @type {State} what the forum shows this person: without what its access rules keep out */
let data = empty
/** @type {Map<string, import('./lib/access.js').Refusal>} */
let refused = new Map()
/** @type {Hyper.Info | null} */
let info = null
/** @type {Map<string, Person>} */
let names = new Map()
let peers = 0
let notice = ''
// the width where the forum shows one pane at a time (style.css has the same number)
const NARROW = matchMedia('(max-width: 760px)')
NARROW.addEventListener('change', () => schedule())
let title = 'Forum'
/** @type {Record<string, Draft>} */
const drafts = {}
/**
 * @type {{ folded: Set<string>, replyTo: string | null, editing: string | null, confirm: string | null,
 *   invite: { link: string, uses: number, qr?: string } | null, members: Hyper.Member[] | null, reports: Report[] | null, hidden: R[] | null,
 *   iconDraft: Uint8Array | null, joining: JoinForm | null, leaveWarning: string | null, forget: boolean, trimN: number,
 *   trimUnit: string, suggest: string | null, suggested: Set<string | null>, menu?: string | null, settings: Access | null }}
 */
const ui = { folded: new Set(), replyTo: null, editing: null, confirm: null, invite: null, members: null, reports: null, hidden: null, iconDraft: null, joining: null, leaveWarning: null, forget: false, trimN: 6, trimUnit: 'months', suggest: null, suggested: new Set(), settings: null }
/** @type {Record<string, Set<string>>} the unread comments of each thread, when it was opened */
const opened = {}
/** @type {News} */
let news = { cursor: null, unread: {} }
/** @type {Forum[]} */
let forums = []
/** @type {{ [instance: string]: { count: number, dot: boolean } }} */
let counts = {}
/** @type {Follow[]} */
let follows = []
let collapsed = false
/** @type {{ id: string | null, stop: Hyper.Unsubscribe | null, items: R[], complete: boolean, thread?: R, asked?: boolean, gone?: boolean }} */
let threadView = { id: null, stop: null, items: [], complete: false }
/** @type {{ items: R[], complete: boolean, seenAtOpen: number | null }} */
let mentionView = { items: [], complete: false, seenAtOpen: null }
/** @type {Record<string, { copies: Hyper.Copies | null, private: boolean, waiting: boolean }>} */
const about = {}


start().catch((err) => {
  app.replaceChildren(h('div', { class: 'desk' }, windowBox('Hyperscape Forum', h('p', { class: 'pad' },
    err.code === 'NOT_ALLOWED' ? 'This forum needs your identity to show who wrote what. Reload the page to be asked again.' : 'The forum could not start: ' + (err.code || '') + ' ' + err.message))))
})

async function start () {
  if (!window.hyper) {
    app.replaceChildren(windowBox('Hyperscape Forum', h('p', { class: 'pad' }, 'Open this forum in Hyperscape: it lives on its members\' computers, not on a server.')))
    return
  }
  if (!hyper) return startPage()
  f = forum(hyper, ctx)
  me = await f.me()
  if (me.moved && !me.movedTo) { // secured without this person (removed or banned): no new address
    app.replaceChildren(windowBox(me.name || 'Forum', h('p', { class: 'pad' }, 'You no longer have access to this forum: it was secured, and you were not taken along.')))
    return
  }
  if (me.key !== at) history.replaceState(null, '', '?instance=' + me.key + location.hash)
  info = await hyper.info()
  title = info.name || title
  document.title = title
  mine = await f.mine()
  news = { cursor: mine.cursor ?? null, unread: mine.unread || {} }
  const stamps = Object.keys(mine).filter((n) => n.startsWith('read/')) // an older format's read stamps, replaced by since(): dropped
  if (stamps.length) f.forget(stamps).catch(() => {})
  let pruned = false
  loadMembers()
  watch(hyper, (state, name) => {
    raw = state
    rebuild()
    names = people(state.profiles, state.avatars)
    if (!pruned && state.complete.threads) { // once per visit: unread only for the threads shown
      pruned = true
      news = { ...news, unread: pruneUnread(news.unread, new Set(state.threads.map((x) => x.id))) }
    }
    if (name === 'threads' || name === 'comments') catchUpSoon()
    schedule()
  })
  catchUpSoon()
  panel().catch(() => {})
  hyper.query('mention').where({ who: me.identity }).live(({ items, complete }) => { mentionView.items = items; mentionView.complete = complete; schedule() }, { limit: 200 })
  hyper.on('members', () => { refreshRole(); loadMembers() })
  hyper.on('peers', (list) => { peers = Array.isArray(list) ? list.length : peers; schedule() })
  hyper.peers().then((list) => { peers = list.length; schedule() }, () => {})
  window.addEventListener('hashchange', () => { ui.replyTo = ui.editing = ui.confirm = ui.joining = null; enter(); schedule() })
  site.notifications?.viewing(at).catch(() => {}) // this forum is shown here, so not notified
  enter()
  schedule()
}

// What is new: since() by message numbers, never by dates.

/** @type {ReturnType<typeof setTimeout> | null} */
let catching = null
function catchUpSoon () {
  clearTimeout(catching)
  catching = setTimeout(async () => {
    let r
    try { r = await f.catchUp({ cursor: news.cursor }, me.identity) } catch { return }
    const unread = { ...news.unread } // merged into what is now (a thread opened meanwhile stays read)
    for (const [k, l] of Object.entries(r.unread)) unread[k] = [...(unread[k] || []), ...l]
    const shown = route().page === 't' ? route().id : null
    news = { cursor: r.cursor, unread: shown ? without(addNew(unread, [], me.identity), shown) : addNew(unread, [], me.identity) } // capped; the open thread is read
    f.saveUnread(news).catch(() => {})
    schedule()
  }, 300)
}

async function panel () {
  const root = site
  const saved = (await root.mine.all().catch(() => /** @type {{ [name: string]: unknown }} */ ({}))).panel
  collapsed = saved ? saved === 'collapsed' : innerWidth < 700 // narrow: collapsed unless chosen
  await loadForums()
  root.notifications?.on?.((u) => {
    if (Object.keys(u).sort().join() !== forums.map((x) => x.key).sort().join()) loadForums().catch(() => {})
    counts = u
    schedule()
  })
  await loadFollows()
}

async function loadForums () {
  forums = await site.instances.list()
  counts = (await site.notifications?.unread?.().catch(() => null)) || counts
  schedule()
}

async function loadFollows () {
  follows = (await site.notifications?.follows?.().catch(() => null)) || []
  schedule()
}

function forumsColumn () {
  const slim = collapsed && !NARROW.matches // one pane at a time: the rail is a whole pane, never a strip
  const toggle = h('button', {
    class: 'link fold-col',
    'aria-expanded': String(!slim),
    'aria-label': slim ? 'Show your forums' : 'Hide your forums',
    onclick: () => { collapsed = !collapsed; schedule(); site.mine.set('panel', collapsed ? 'collapsed' : 'open').catch(() => {}) }
  }, slim ? '»' : '«')
  /** @param {Forum} i */
  const row = (i) => {
    const c = /** @type {{ count?: number, dot?: boolean }} */ (counts[i.key] || {})
    const label = i.name || shortKey(i.key)
    return h('li', {},
      h('div', { class: 'forum-row' },
        h('a', { class: 'forum', href: '?instance=' + i.key, 'aria-current': i.key === at ? 'page' : null, title: label },
          h('span', { class: 'grow name' }, slim ? label.slice(0, 2) : label),
          c.count ? h('span', { class: 'num', 'aria-label': c.count + ' unread' }, String(c.count)) : c.dot ? h('span', { class: 'dot', 'aria-label': 'new posts' }, '●') : null),
        slim ? null : h('details', { class: 'menu', open: ui.menu === i.key ? '' : null, ontoggle: (e) => { if (e.target.open) { if (ui.menu !== i.key) readAbout(i); ui.menu = i.key } else if (ui.menu === i.key) ui.menu = null } },
          h('summary', { 'aria-label': 'Menu of ' + label }, '…'),
          h('div', { class: 'drop' }, ...aboutLines(i), h('button', { class: 'link', onclick: () => askLeave(i) }, 'Leave')))),
      ui.confirm === 'secure' + i.key ? secureBox(i) : null,
      ui.confirm === 'trim' + i.key ? trimBox(i) : null,
      ui.confirm === 'leave' + i.key ? h('div', { class: 'confirm-box small', role: 'alert' },
        h('p', {}, ui.leaveWarning || 'Leave ' + label + '? Its posts stay with its members; your notifications, unread marks and follows here go.'),
        h('button', { class: 'link', onclick: () => leave(i) }, 'Leave'), h('button', { class: 'link', onclick: () => { ui.confirm = null; schedule() } }, 'Cancel')) : null)
  }
  return h('nav', { class: slim ? 'forums collapsed' : 'forums', 'aria-label': 'Your forums' },
    h('div', { class: 'col-head' }, slim ? null : h('span', { class: 'grow' }, 'Forums'), toggle),
    h('ul', {}, ...forums.map(row)),
    h('button', { class: 'link add', 'aria-label': 'Join or make a forum', onclick: () => { ui.joining = { name: '', mode: 'private', link: '', error: '', busy: false }; schedule() } }, slim ? '+' : '+ Join or make'))
}

/** @param {Forum} i */
async function readAbout (i) {
  const x = site.instance(i.key)
  const [copies, info, st] = await Promise.all([x.copies().catch(() => null), x.info().catch(() => null), x.status().catch(() => null)])
  about[i.key] = { copies, private: !!info?.private, waiting: !!st?.warnings?.some((w) => w.code === 'RENEW_WAITING') }
  schedule()
}

/** @param {Forum} i */
function aboutLines (i) {
  const a = about[i.key]
  const line = a?.copies && copiesLine(a.copies)
  return [
    line ? h('p', { class: 'small copies' }, line.text) : null,
    line?.warn ? h('p', { class: 'small copies-warn', role: 'note' }, line.warn) : null,
    a?.private && i.role === 'owner'
      ? h('p', { class: 'small' }, h('button', { class: 'link', onclick: () => act(async () => { await site.instance(i.key).rotateKey(); notice = 'Key changed.' }) }, 'Change key'), ' ', CHANGE_KEY)
      : null,
    a?.private && ADMINS.has(i.role) ? h('button', { class: 'link', onclick: () => { ui.confirm = 'secure' + i.key; ui.forget = false; schedule() } }, 'Secure this place…') : null,
    ADMINS.has(i.role) ? h('button', { class: 'link', onclick: () => { ui.confirm = 'trim' + i.key; schedule() } }, 'Trim history…') : null,
    a?.waiting ? h('p', { class: 'small', role: 'note' }, RENEW_WAITING) : null
  ]
}

/** @param {Forum} i */
function secureBox (i) {
  return h('div', { class: 'confirm-box small', role: 'alert' },
    h('p', {}, SECURE_TEXT),
    h('label', {}, h('input', { type: 'checkbox', checked: ui.forget ? '' : null, onchange: (e) => { ui.forget = e.target.checked; schedule() } }), ' Also delete history before now'),
    ui.forget ? h('p', { role: 'note' }, FORGET_TEXT) : null,
    h('button', { class: 'link', onclick: () => secure(i) }, 'Secure'), h('button', { class: 'link', onclick: () => { ui.confirm = null; schedule() } }, 'Cancel'))
}

/** @param {Forum} i */
function trimBox (i) {
  return h('div', { class: 'confirm-box small', role: 'alert' },
    h('p', {}, 'Keep the last ',
      h('input', { type: 'number', min: 1, max: 1000, value: ui.trimN, 'aria-label': 'How many', style: 'width:4em', oninput: (e) => { ui.trimN = Math.max(1, Number(e.target.value) || 1) } }), ' ',
      h('select', { 'aria-label': 'Unit', onchange: (e) => { ui.trimUnit = e.target.value } }, ...['days', 'weeks', 'months', 'years'].map((u) => h('option', { value: u, selected: ui.trimUnit === u ? '' : null }, u)))),
    h('p', { role: 'note' }, TRIM_TEXT),
    h('button', { class: 'link', onclick: () => trim(i) }, 'Trim'), h('button', { class: 'link', onclick: () => { ui.confirm = null; schedule() } }, 'Cancel'))
}

/** @param {Forum} i */
async function secure (i) {
  ui.confirm = null
  notice = 'Securing ' + (i.name || 'this forum') + '…'
  schedule()
  try {
    const r = await site.instance(i.key).secure({ forget: ui.forget })
    const st = await site.instance(r.key).status().catch(() => null)
    const waiting = !!st?.warnings?.some((w) => w.code === 'RENEW_WAITING')
    notice = 'Secured.' + (waiting ? ' ' + RENEW_WAITING : '')
    if (i.key === at) location.search = '?instance=' + r.key
    else await loadForums()
  } catch (err) {
    notice = renewError(/** @type {Hyper.Failure} */ (err), (k) => names.get(k)?.name || null)
  }
  schedule()
}

/** @param {Forum} i */
async function trim (i) {
  ui.confirm = null
  const before = trimBefore(ui.trimN, ui.trimUnit)
  notice = 'Trimming…'
  schedule()
  try {
    await site.instance(i.key).trimHistory({ before })
    notice = 'Trimmed: posts from before ' + new Date(before).toLocaleDateString() + ' are deleted.'
  } catch (err) {
    notice = renewError(/** @type {Hyper.Failure} */ (err))
  }
  schedule()
}

async function suggestSecure () {
  if (!ADMINS.has(me.role) || ui.suggested.has(at)) return
  const info = await hyper.info().catch(() => null)
  if (!info?.private) return
  ui.suggested.add(at)
  ui.suggest = at
}

function suggestion () {
  if (ui.suggest !== at) return null
  const i = forums.find((x) => x.key === at) || /** @type {Forum} */ ({ key: at, name: title, role: me.role })
  return h('p', { class: 'notice', role: 'note' }, SUGGEST_SECURE, ' ',
    h('button', { class: 'link', onclick: () => { ui.suggest = null; ui.confirm = 'secure' + at; ui.menu = at; readAbout(i); schedule() } }, 'Secure this place…'), ' ',
    h('button', { class: 'link', onclick: () => { ui.suggest = null; schedule() } }, 'Dismiss'))
}

// An owner may leave, warned: without an admin, nobody can make boards or moderators any more.
/** @param {Forum} i */
async function askLeave (i) {
  ui.leaveWarning = null
  if (i.role === 'owner') {
    const admins = (await site.instance(i.key).members().catch(() => [])).filter((m) => m.role === 'admin' && !m.you)
    ui.leaveWarning = 'You own ' + (i.name || 'this forum') + '. It lives on while its members keep it, ' + (admins.length
      ? `and its ${admins.length === 1 ? 'admin' : admins.length + ' admins'} can still make boards and moderators.`
      : 'but nobody can make boards or moderators any more: name an admin first (Members).') + ' Leave it?'
  }
  ui.confirm = 'leave' + i.key
  schedule()
}

/** @param {Forum} i */
async function leave (i) {
  ui.confirm = null
  await act(async () => {
    await site.instances.leave(i.key)
    if (i.key !== at) return loadForums()
    const next = forums.find((x) => x.key !== i.key)
    location.search = next ? '?instance=' + next.key : ''
  })
}

function joinBox () {
  const s = /** @type {JoinForm} */ (ui.joining) // drawn only while it is open
  /** @param {() => Promise<unknown>} fn */
  const run = async (fn) => {
    s.busy = true
    s.error = ''
    schedule()
    try { await fn() } catch (e) { const err = /** @type {Hyper.Failure} */ (e); s.error = (err.code === 'NOT_ALLOWED' ? 'Not allowed: ' : '') + err.message }
    s.busy = false
    schedule()
  }
  return windowBox('Join or make a forum',
    h('div', { class: 'thread' }, ...joinForms(s, run, (key) => { location.search = '?instance=' + key }),
      h('div', { class: 'row-end' }, h('button', { class: 'link', onclick: () => { ui.joining = null; schedule() } }, 'Close'))))
}

/**
 * @param {JoinForm} s
 * @param {(fn: () => Promise<unknown>) => Promise<void>} run
 * @param {(key: string) => void} open
 */
function joinForms (s, run, open) {
  const root = site
  return [s.error ? h('p', { class: 'notice', role: 'alert' }, s.error) : null,
    h('h3', {}, 'Make a forum'),
    h('p', { class: 'small' }, 'It is yours: you make its boards, its invites and its moderators. It lives on its members\' computers.'),
    h('form', { class: 'row-end start', onsubmit: (e) => { e.preventDefault(); run(async () => {
      const made = await root.instances.create(s.name, { public: s.mode !== 'private' })
      if (s.mode === 'apply') await forum(root.instance(made.key)).setAccess({ ...defaults(true), mode: 'apply' })
      open(made.key)
    }) } },
      h('input', { 'aria-label': 'Name of the forum', placeholder: 'Name', maxlength: 200, value: s.name, oninput: (e) => { s.name = e.target.value } }),
      h('div', { class: 'modes', role: 'radiogroup', 'aria-label': 'Who can join' }, ...MODES.map((m) => h('label', { class: 'small' },
        h('input', { type: 'radio', name: 'mode', checked: s.mode === m ? '' : null, onchange: () => { s.mode = m } }), ' ' + MODE_TEXT[m]))),
      s.mode === 'private' ? null : h('p', { class: 'small', role: 'note' }, 'A public forum stays public for good. You set the limits for new people later, in Members.'),
      h('button', { class: 'btn', disabled: s.busy ? '' : null }, 'Make forum')),
    h('h3', {}, 'Join a forum'),
    h('form', { class: 'row-end start', onsubmit: (e) => { e.preventDefault(); run(async () => open((await root.instances.join(s.link.trim())).key)) } },
      h('input', { class: 'wide', 'aria-label': 'Link of the forum', placeholder: 'hg:… an invite, or the link of a public forum', value: s.link, oninput: (e) => { s.link = e.target.value } }),
      h('button', { class: 'btn', disabled: s.busy ? '' : null }, 'Join'))]
}

/** @typedef {{ page: string, id: string | null }} Route */

/** @param {Route} r */
function boardsColumn (r) {
  const boards = boardTree(data.boards)
  const current = currentBoard(r)
  const sums = [...summarize(data.threads, data.comments, data.votes).values()]
  /** @param {string} id */
  const fresh = (id) => sums.some((x) => x.thread.board === id && x.thread.id in news.unread)
  /** @param {R} b @param {boolean} [sub] */
  const boardRow = (b, sub) => h('li', {}, h('a', { class: 'board', href: '#/b/' + b.id, 'aria-current': current?.id === b.id ? 'true' : null },
    h('span', { class: 'mark', 'aria-label': fresh(b.id) ? 'new' : null }, fresh(b.id) ? '■' : ' '),
    h('span', { class: 'grow' }, (sub ? '▸ ' : '') + b.name),
    h('span', { class: 'small' }, String(sums.filter((x) => x.thread.board === b.id).length))))
  return h('nav', { class: 'boards', 'aria-label': 'Boards' },
    h('div', { class: 'col-head' }, backLink('#/forums'), h('span', { class: 'grow' }, 'Boards')),
    boards.length ? h('ul', {}, ...boards.flatMap((b) => [boardRow(b.board), ...b.subs.map((x) => boardRow(x, true))])) : h('p', { class: 'pad small' }, data.complete.boards ? 'No board yet.' : 'Loading…'),
    ADMINS.has(me.role) ? h('p', { class: 'pad' }, h('a', { href: '#/board/new' }, '+ New board')) : null)
}

/** @param {Route} r */
function currentBoard (r) {
  const flat = boardTree(data.boards).flatMap((b) => [b.board, ...b.subs])
  const id = r.page === 't' ? (data.threads.find((x) => x.id === r.id) || threadView.thread)?.board : ['b', 'new'].includes(r.page) ? r.id : null
  return flat.find((b) => b.id === id) || (r.page === 'b' ? flat[0] : null) || null
}

/** @param {(f: Follow) => boolean} match */
const followOf = (match) => follows.find((x) => x.place === at && match(x))

/** @param {Follow | undefined} existing @param {() => Hyper.Follow} make */
function followButton (existing, make) {
  return h('button', {
    class: 'link',
    'aria-pressed': String(!!existing),
    onclick: () => act(async () => {
      if (existing) await site.notifications.unfollow(existing.id)
      else await site.notifications.follow(make())
      await loadFollows()
    })
  }, existing ? 'Following' : 'Follow')
}

/** @param {R} b */
const followBoard = (b) => followButton(followOf((x) => x.where?.board === b.id), () => ({ place: /** @type {string} */ (at), type: 'thread', where: { board: b.id }, says: ('new thread in ' + b.name).slice(0, 60), open: '#/r/{id}' }))
/** @param {string} key */
const followPerson = (key) => followButton(followOf((x) => x.by === key), () => ({ place: /** @type {string} */ (at), type: ['thread', 'comment'], by: key, says: (nameOf(key) + ' posted').slice(0, 60), open: '#/r/{id}' }))

async function refreshRole () {
  me.role = await hyper.getRole(me.identity).catch(() => me.role)
  schedule()
}

/** @returns {Route} */
function route () {
  const [page = '', id = null] = location.hash.replace(/^#\/?/, '').split('/')
  return { page: page || 'b', id }
}

function enter () {
  const r = route()
  if (r.page === 'r') return toThread(r.id)
  if (r.page === 't') opened[/** @type {string} */ (r.id)] = new Set(news.unread[/** @type {string} */ (r.id)] || []) // a thread's page names it
  if (r.page === 't' && threadView.id !== r.id) {
    threadView.stop?.()
    threadView = { id: r.id, stop: null, items: [], complete: false }
    threadView.stop = hyper.query('comment').on(/** @type {string} */ (r.id)).live(({ items, complete }) => { threadView.items = items; threadView.complete = complete; schedule() }, { limit: LIMITS.thread })
  }
  if (r.page === 'members') loadMembers()
  if (r.page === 'mod') loadModeration()
  if (r.page === 'mentions') mentionView.seenAtOpen = mine.mentions ?? 0
  window.scrollTo(0, 0)
}

// shortcut: opens the comment's thread at its top, not scrolled to the comment; scroll there if people ask.
/** @param {string | null} id */
async function toThread (id) {
  const record = (await hyper.get(decodeURIComponent(id || '')).catch(() => null))?.record
  const thread = record?.type === 'thread' ? record.id : record?.type === 'comment' ? record.thread : null
  location.replace(thread ? '#/t/' + thread : '#/b')
}

async function loadMembers () {
  ui.members = await hyper.members().catch((/** @type {Hyper.Failure} */ err) => { say(err); return [] })
  rebuild()
}

/** @returns {import('./lib/access.js').Ctx} what the access rules read */
function ctx () {
  const staff = new Set((ui.members || []).filter((m) => MODERATORS.has(m.role) && !m.banned).map((m) => m.identity))
  if (MODERATORS.has(me.role)) staff.add(me.identity)
  return { access: accessOf(raw.access, !!info?.public), threads: raw.threads, comments: raw.comments, boards: raw.boards, applications: raw.applications, verdicts: raw.verdicts, releases: raw.releases, staff }
}

function rebuild () {
  refused = judge(ctx())
  const mod = MODERATORS.has(me.role)
  data = { ...raw, threads: seen(refused, raw.threads, me.identity, mod), comments: seen(refused, raw.comments, me.identity, mod) }
  schedule()
}

const access = () => ctx().access
const mayPost = () => !raw.complete.verdicts || standing(ctx(), me.identity).state === 'accepted' // not judged before the verdicts are here

/** What stands where a person who may not post yet would write. */
function applyHint () {
  return h('p', { class: 'pad-x small', role: 'note' }, 'You can read this forum. To post, ', h('a', { href: '#/members' }, 'apply to write'), '.')
}

async function loadModeration () {
  const [reports, ht, hc] = await Promise.all([
    hyper.reports().catch(() => ({ items: [] })),
    hyper.query('thread').moderated('hidden').latest(50).catch(() => ({ items: [] })),
    hyper.query('comment').moderated('hidden').latest(50).catch(() => ({ items: [] }))
  ])
  /** @type {Report[]} */
  const items = reports.items || []
  for (const it of items) it.record = (await hyper.get(it.on).catch(() => null))?.record || null
  ui.reports = items
  ui.hidden = [...ht.items, ...hc.items].sort((a, b) => b.stamp - a.stamp)
  schedule()
}

let pending = false
function schedule () {
  if (pending) return
  pending = true
  setTimeout(() => { pending = false; draw() }, 16) // a timer, not a frame: a tab in the background keeps up too
}

function draw () {
  // the element being typed in keeps its focus and caret across the redraw
  const active = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.k
  const sel = active ? /** @type {[number, number]} */ ([/** @type {HTMLInputElement} */ (document.activeElement).selectionStart, /** @type {HTMLInputElement} */ (document.activeElement).selectionEnd]) : null
  const r = route()
  const pane = r.page === 'forums' || r.page === 'boards' ? r.page : 'desk'
  const page = /** @type {Record<string, (id: string) => HTMLElement>} */ ({ b: frontPage, t: threadPage, new: newThreadPage, mentions: mentionsPage, you: youPage, members: membersPage, mod: moderationPage, board: boardPage })[r.page] || frontPage
  app.replaceChildren(h('div', { class: 'layout at-' + pane }, forumsColumn(), boardsColumn(r),
    h('div', { class: 'desk' }, bar(), notice ? h('p', { class: 'notice', role: 'alert' }, notice, ' ', h('button', { class: 'link', onclick: () => { notice = ''; schedule() } }, 'Dismiss')) : null, suggestion(), nameBanner(), mayPost() ? null : h('p', { class: 'notice', role: 'note' }, 'You can read this forum. To post, ', h('a', { href: '#/members' }, 'apply to write'), '.'),
      ui.joining ? joinBox() : null, page(/** @type {string} */ (r.id)))))
  if (active) {
    const el = /** @type {HTMLInputElement | null} */ (app.querySelector(`[data-k="${active}"]`))
    if (el) { el.focus(); if (sel && el.setSelectionRange) try { el.setSelectionRange(...sel) } catch {} }
  }
  if (r.page === 't') markThreadRead(/** @type {string} */ (r.id))
  if (r.page === 'mentions') markMentionsSeen()
}

function bar () {
  /** @type {Person} */
  const p = names.get(me.identity) || {}
  const up = parent()
  return h('nav', { class: 'bar', 'aria-label': 'Forum' },
    up ? backLink(up) : null,
    h('a', { href: '#/', class: 'brand' }, h('img', { src: 'icon.svg', alt: '', width: 16, height: 16 }), title),
    h('a', { href: './', title: 'Your forums, make one, join one' }, 'All forums'),
    h('span', { class: 'grow' }),
    h('a', { href: '#/mentions', 'aria-current': route().page === 'mentions' ? 'page' : null }, 'Mentions'),
    h('a', { href: '#/members', 'aria-current': route().page === 'members' ? 'page' : null }, 'Members'),
    MODERATORS.has(me.role) ? h('a', { href: '#/mod', 'aria-current': route().page === 'mod' ? 'page' : null }, 'Moderation') : null,
    h('a', { href: '#/you', class: 'who', 'aria-current': route().page === 'you' ? 'page' : null, title: 'You · ' + shortKey(me.identity) }, avatar(me.identity), p.name || 'You'))
}

// Narrow, one pane shows (forums, boards, then the desk): Back goes up one, the shell's Back goes where you were.
/** @param {string} href */
const backLink = (href) => h('a', { class: 'back', href }, '‹ Back')

function parent () {
  const r = route()
  if (r.page === 'forums') return null
  if (r.page === 'boards') return '#/forums'
  const board = currentBoard(r)
  return board && ['t', 'new'].includes(r.page) ? '#/b/' + board.id : '#/boards'
}

function nameBanner () {
  if (names.get(me.identity)?.name || !data.complete.profiles) return null
  const d = draft('name')
  return h('form', { class: 'banner', onsubmit: (e) => { e.preventDefault(); act(() => f.setName(d.text)) } },
    h('label', { for: 'name-first' }, 'Pick the name people see next to your posts:'),
    h('input', { id: 'name-first', 'data-k': 'name', value: d.text, maxlength: 40, oninput: (e) => { d.text = e.target.value } }),
    h('button', { class: 'btn' }, 'Save'))
}

/** @param {string} title @param {...unknown} children */
function windowBox (title, ...children) {
  return h('section', { class: 'window', 'aria-label': title },
    h('div', { class: 'title' }, h('h1', {}, title)),
    ...children)
}

/** @param {string} left @param {string} right */
function status (left, right) {
  return h('div', { class: 'status' }, h('span', {}, left), h('span', { class: 'grow' }), h('span', {}, right))
}

const online = () => (peers === 1 ? '1 peer online' : peers + ' peers online') + (Object.values(data.complete).every(Boolean) ? ' · complete' : ' · loading…')

/** @param {string | null} boardId */
function frontPage (boardId) {
  const current = currentBoard({ page: 'b', id: boardId })
  const sums = summarize(data.threads, data.comments, data.votes)
  const tallied = tally(data.votes)
  /** @param {Summary} s */
  const isUnread = (s) => s.thread.id in news.unread
  const sort = SORTS.includes(/** @type {string} */ (mine.sort)) ? /** @type {string} */ (mine.sort) : 'activity'
  const list = current ? sortThreads([...sums.values()].filter((s) => s.thread.board === current.id), sort) : []
  const unreadCount = list.filter(isUnread).length

  return windowBox(title,
    h('main', { class: 'threads' },
      current
        ? [h('div', { class: 'head' },
            h('h2', {}, current.name),
            followBoard(current),
            ADMINS.has(me.role) ? h('a', { href: '#/board/' + current.id, class: 'small' }, 'Edit board') : null,
            mayPost() ? h('a', { class: 'btn', href: '#/new/' + current.id }, 'New thread') : h('a', { class: 'btn', href: '#/members' }, 'Apply to write')),
          current.about ? h('p', { class: 'about' }, current.about) : null,
          h('div', { class: 'sorts', role: 'group', 'aria-label': 'Sort threads' }, h('span', {}, 'Sort:'),
            ...SORTS.map((s) => h('button', { class: 'seg', 'aria-pressed': String(s === sort), onclick: () => { mine.sort = s; schedule(); act(() => f.setSort(s)) } }, SORT_LABELS[s]))),
          h('div', { class: 'rule', 'aria-hidden': 'true' }, '┌' + '─'.repeat(200)),
          list.length
            ? h('ol', { class: 'list' }, ...list.map((s) => threadRow(s, isUnread(s), tallied)))
            : h('p', { class: 'pad' }, data.complete.threads ? 'No thread here yet: start one.' : 'Loading…')]
        : h('p', { class: 'pad' }, data.complete.boards ? (ADMINS.has(me.role) ? 'Make the first board to start.' : 'No board yet: an admin makes them.') : 'Loading…')),
    status(`${list.length} threads · ${unreadCount} unread`, online()))
}

/** @param {Summary} s @param {boolean} isUnread @param {Tally} tallied */
function threadRow (s, isUnread, tallied) {
  const t = s.thread
  return h('li', { class: 'row' },
    h('span', { class: 'pipe', 'aria-hidden': 'true' }, '│'),
    h('span', { class: 'mark', 'aria-label': isUnread ? 'unread' : 'read' }, isUnread ? '■' : ' '),
    h('div', { class: 'grow' },
      h('a', { href: '#/t/' + t.id, class: isUnread ? 'ttl unread' : 'ttl' }, t.title),
      h('div', { class: 'meta' }, byline(t.author), h('span', {}, `${s.replies} ${s.replies === 1 ? 'reply' : 'replies'}`), h('span', {}, ago(s.activity)))),
    votes(t.id, tallied))
}

/** @param {string} author */
function byline (author) {
  return h('span', { class: author === me.identity ? 'by me' : 'by', title: shortKey(author) }, avatar(author), nameOf(author))
}

/** @param {string} key */
const nameOf = (key) => names.get(key)?.name || shortKey(key)

/** @param {string} key */
function avatar (key) {
  const bytes = names.get(key)?.icon
  const span = h('span', { class: 'icon', 'aria-hidden': 'true' })
  span.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges"><path fill="currentColor" d="${icon.path(icon.valid(bytes) ? bytes : icon.fromKey(key))}"/></svg>`
  return span
}

/** @param {string} id @param {Tally} tallied */
function votes (id, tallied) {
  const v = voteOf(tallied, id, me.identity)
  /** @param {number} n */
  const cast = (n) => act(() => f.vote(id, nextVote(v, n)))
  return h('div', { class: 'votes' },
    h('button', { class: 'vote', 'aria-label': 'Vote up', 'aria-pressed': String(v === 1), onclick: () => cast(1) }, '▲'),
    h('span', { class: 'score' }, String(score(tallied, id))),
    h('button', { class: 'vote', 'aria-label': 'Vote down', 'aria-pressed': String(v === -1), onclick: () => cast(-1) }, '▼'))
}

/** @param {string} id */
function threadPage (id) {
  const t = data.threads.find((x) => x.id === id) || threadView.thread
  if (!t) {
    if (threadView.id === id && !threadView.asked) {
      threadView.asked = true
      hyper.get(id).then(({ record }) => { if (record) threadView.thread = record; threadView.gone = !record; schedule() }, () => {})
    }
    return windowBox('Thread', h('p', { class: 'pad' }, threadView.gone ? 'This thread was deleted or hidden.' : 'Loading…'), h('p', { class: 'pad' }, h('a', { href: '#/' }, '◂ Boards')))
  }
  const board = data.boards.find((b) => b.id === t.board)
  const tallied = tally(data.votes)
  const items = seen(refused, threadView.items, me.identity, MODERATORS.has(me.role))
  const rows = tree(items, id)
  /** @param {R} c */
  const fresh = (c) => !!opened[id]?.has(c.id)
  const shown = visible(rows, ui.folded)
  const newCount = items.filter(fresh).length

  return windowBox(board?.name || 'Thread',
    h('div', { class: 'thread' },
      h('a', { href: board ? '#/b/' + board.id : '#/' }, '◂ ' + (board?.name || 'Boards')),
      h('article', { class: 'op' },
        ui.editing === t.id ? editForm(t, true) : [
          h('h2', { class: 'big' }, t.title),
          h('div', { class: 'meta' }, byline(t.author), h('span', {}, ago(t.stamp)), t.edited ? h('span', {}, '(edited)') : null, h('span', {}, `${items.length} replies`)),
          postText(t.text)],
        actions(t, tallied))),
    h('div', { class: 'rule pad-x', 'aria-hidden': 'true' }, `── Replies · ${rows.filter((r) => r.comment).length} ` + '─'.repeat(200)),
    h('ol', { class: 'tree', 'aria-label': 'Replies' }, ...shown.map((r) => replyRow(r, tallied, fresh))),
    !mayPost() ? applyHint() : ui.replyTo === null || ui.replyTo === id ? composer(id, id, 'Reply to the thread') : h('p', { class: 'pad-x' }, h('button', { class: 'link', onclick: () => { ui.replyTo = null; schedule() } }, 'Reply to the thread')),
    status(`${shown.filter((r) => r.comment).length} of ${rows.filter((r) => r.comment).length} replies shown · ${newCount} new`, threadView.complete ? 'complete: every reply is here' : 'loading replies…'))
}

/** @param {Row} r @param {Tally} tallied @param {(c: R) => boolean} fresh */
function replyRow (r, tallied, fresh) {
  const c = r.comment
  const folded = ui.folded.has(r.id)
  const segs = r.segs.map((s) => h('span', { class: 'seg-' + s, 'aria-hidden': 'true' }, /** @type {Record<string, string>} */ ({ pipe: '│ ', blank: '  ', tee: '├─', elbow: '└─' })[s]))
  const toggle = h('button', { class: 'fold', 'aria-expanded': String(!folded), 'aria-label': folded ? 'Unfold' : 'Fold', onclick: () => { folded ? ui.folded.delete(r.id) : ui.folded.add(r.id); schedule() } }, folded ? '[+]' : '[−]')
  if (!c) {
    return h('li', { class: 'reply' }, ...segs, h('div', { class: 'body' }, h('div', { class: 'meta' }, r.under ? toggle : null, h('span', { class: 'small' }, '(deleted)')),
      folded ? h('div', { class: 'small' }, `(${r.under} replies folded)`) : null))
  }
  return h('li', { class: 'reply', id: 'c-' + c.id },
    ...segs,
    h('div', { class: 'body' },
      h('div', { class: 'meta' }, toggle, byline(c.author), h('span', {}, ago(c.stamp)), c.edited ? h('span', {}, '(edited)') : null,
        fresh(c) ? h('span', { class: 'new', 'aria-label': 'new since your last visit' }, '■ new') : null),
      folded
        ? h('div', { class: 'small' }, r.under ? `(${r.under + 1} replies folded)` : '(folded)')
        : [ui.editing === c.id ? editForm(c, false) : postText(c.text), actions(c, tallied),
            ui.replyTo === c.id ? composer(c.thread, c.id, 'Reply to ' + nameOf(c.author)) : null]))
}

/** @param {unknown} text */
function postText (text) {
  const div = h('div', { class: 'text' })
  div.innerHTML = renderText(text, (k) => names.get(k)?.name || null) // escaped by render: only the subset's tags
  return div
}

/** @param {R} rec @param {Tally} tallied */
function actions (rec, tallied) {
  const mineRec = rec.author === me.identity
  const key = 'c' + rec.id
  return h('div', { class: 'actions' },
    votes(rec.id, tallied),
    h('button', { class: 'link', onclick: () => { ui.replyTo = rec.type === 'thread' ? null : rec.id; schedule() } }, 'Reply'),
    h('button', { class: 'link', onclick: () => quote(rec) }, 'Quote'),
    mineRec ? h('button', { class: 'link', onclick: () => { ui.editing = rec.id; const d = draft('e' + rec.id); Object.assign(d, toDraft(rec.text, (k) => names.get(k)?.name || null)); d.text = /** @type {string} */ (d.draft); d.title = rec.title || ''; schedule() } }, 'Edit') : null,
    mineRec ? confirmButton(key + 'del', 'Delete', () => act(() => f.remove(rec.id))) : null,
    !mineRec ? confirmButton(key + 'rep', 'Report', () => act(async () => { await f.report(rec.id, 'reported from the forum'); say('Reported: the moderators will see it.') })) : null,
    MODERATORS.has(me.role) ? confirmButton(key + 'hide', 'Hide', () => act(() => f.hide(rec.id))) : null)
}

/** @param {string} key @param {string} label @param {() => void} run */
function confirmButton (key, label, run) {
  if (ui.confirm !== key) return h('button', { class: 'link', onclick: () => { ui.confirm = key; schedule() } }, label)
  return h('span', { class: 'confirm' }, label + '? ',
    h('button', { class: 'link', onclick: () => { ui.confirm = null; run() } }, 'Yes'), ' ',
    h('button', { class: 'link', onclick: () => { ui.confirm = null; schedule() } }, 'No'))
}

/** @param {R} rec */
function quote (rec) {
  const d = draft('r' + rec.id)
  const lines = plain(rec.text, (k) => names.get(k)?.name || null).slice(0, 300)
  d.text = `> ${lines}\n\n` + d.text
  ui.replyTo = rec.type === 'thread' ? null : rec.id
  schedule()
}

/** @param {string} k */
function draft (k) {
  if (!drafts[k]) drafts[k] = { text: '', title: '', picks: {} }
  return drafts[k]
}

/** @param {string} k @param {Draft} d @param {string} label */
function textBox (k, d, label, rows = 5) {
  const at = /@([^\s@]*)$/.exec(d.text.slice(0, d.caret ?? d.text.length))
  const matches = /** @type {Array<[string, Person & { name: string }]>} */ (at ? [...names.entries()].filter(([key, p]) => p.name && key !== me.identity && p.name.toLowerCase().startsWith(at[1].toLowerCase())).slice(0, 6) : [])
  const ta = /** @type {HTMLTextAreaElement} */ (h('textarea', {
    id: k, 'data-k': k, rows, class: 'text', placeholder: 'Write here. @name to mention someone.',
    oninput: (e) => { d.text = e.target.value; d.caret = e.target.selectionStart; schedule() }
  }))
  ta.value = d.text
  return [h('label', { for: k, class: 'label' }, label), ta,
    matches.length ? h('ul', { class: 'suggest', 'aria-label': 'Mention' }, ...matches.map(([key, p]) => h('li', {}, h('button', {
      type: 'button',
      class: 'link',
      onclick: () => {
        const end = d.caret ?? d.text.length
        const startAt = end - /** @type {RegExpExecArray} */ (at)[0].length
        d.text = d.text.slice(0, startAt) + '@' + p.name + ' ' + d.text.slice(end)
        d.caret = startAt + p.name.length + 2
        d.picks[p.name] = key
        schedule()
      }
    }, avatar(key), p.name, h('span', { class: 'small' }, ' ' + shortKey(key)))))) : null,
    h('p', { class: 'hint small' }, '**bold** · _italic_ · `code` · > quote · [link](hyper://key/page) · @name')]
}

/** @param {string} thread @param {string} on @param {string} label */
function composer (thread, on, label) {
  const k = 'r' + on
  const d = draft(k)
  return h('form', { class: 'composer', 'aria-label': label, onsubmit: (e) => {
    e.preventDefault()
    act(async () => {
      await f.reply(thread, on, toStored(d.text, d.picks))
      delete drafts[k]
      ui.replyTo = null
    })
  } }, ...textBox(k, d, label), h('div', { class: 'row-end' }, on !== thread ? h('button', { type: 'button', class: 'link', onclick: () => { ui.replyTo = null; schedule() } }, 'Cancel') : null, h('button', { class: 'btn' }, 'Post reply')))
}

/** @param {R} rec @param {boolean} isThread */
function editForm (rec, isThread) {
  const k = 'e' + rec.id
  const d = draft(k)
  return h('form', { class: 'composer', onsubmit: (e) => {
    e.preventDefault()
    act(async () => {
      await f.edit(rec, isThread ? { title: d.title, text: toStored(d.text, d.picks) } : { text: toStored(d.text, d.picks) })
      delete drafts[k]
      ui.editing = null
    })
  } },
  isThread ? [h('label', { for: k + 't', class: 'label' }, 'Title'), h('input', { id: k + 't', 'data-k': k + 't', class: 'wide', value: d.title, maxlength: 300, oninput: (e) => { d.title = e.target.value } })] : null,
  ...textBox(k, d, 'Edit'),
  h('div', { class: 'row-end' }, h('button', { type: 'button', class: 'link', onclick: () => { ui.editing = null; schedule() } }, 'Cancel'), h('button', { class: 'btn' }, 'Save')))
}

/** @param {string} id */
function markThreadRead (id) {
  if (!(id in news.unread)) return
  news = { ...news, unread: without(news.unread, id) }
  f.saveUnread(news).catch(say)
}

/** @param {string} boardId */
function newThreadPage (boardId) {
  if (!mayPost()) return windowBox('New thread', applyHint())
  const board = data.boards.find((b) => b.id === boardId)
  const k = 'n' + boardId
  const d = draft(k)
  return windowBox('New thread',
    h('form', { class: 'thread', onsubmit: (e) => {
      e.preventDefault()
      act(async () => {
        const t = await f.post(boardId, { title: d.title, text: toStored(d.text, d.picks) })
        delete drafts[k]
        location.hash = '#/t/' + t.id
      })
    } },
    h('a', { href: '#/b/' + boardId }, '◂ ' + (board?.name || 'Boards')),
    h('h2', { class: 'big' }, 'New thread in ' + (board?.name || '…')),
    h('label', { for: k + 't', class: 'label' }, 'Title'),
    h('input', { id: k + 't', 'data-k': k + 't', class: 'wide', value: d.title, maxlength: 300, required: true, oninput: (e) => { d.title = e.target.value } }),
    ...textBox(k, d, 'Text', 10),
    h('div', { class: 'row-end' }, h('button', { class: 'btn' }, 'Post thread'))))
}

/** @param {string} id */
function boardPage (id) {
  if (!ADMINS.has(me.role)) return windowBox('Boards', h('p', { class: 'pad' }, 'Only admins make and edit boards.'))
  const board = id === 'new' ? null : data.boards.find((b) => b.id === id)
  const k = 'b' + id
  const d = drafts[k] || Object.assign(draft(k), board ? { title: board.name, text: board.about || '', parent: board.parent || '', order: String(board.order || 0), slow: String(board.slow || 0) } : { parent: '', order: '0', slow: '0' })
  const tops = data.boards.filter((b) => !b.parent && b.id !== id)
  return windowBox(board ? 'Edit board' : 'New board',
    h('form', { class: 'thread', onsubmit: (e) => {
      e.preventDefault()
      act(async () => {
        const fields = { name: d.title, about: d.text, order: Number(d.order) || 0, parent: d.parent || null }
        const slow = Math.max(0, Math.floor(Number(d.slow)) || 0)
        const b = board ? await f.editBoard(board.id, { name: fields.name, about: fields.about, order: fields.order, slow }) : await f.makeBoard({ ...fields, slow })
        delete drafts[k]
        location.hash = '#/b/' + (board ? board.id : b.id)
      })
    } },
    h('a', { href: '#/' }, '◂ Boards'),
    h('label', { for: k + 'n', class: 'label' }, 'Name'),
    h('input', { id: k + 'n', 'data-k': k + 'n', class: 'wide', value: d.title, maxlength: 80, required: true, oninput: (e) => { d.title = e.target.value } }),
    h('label', { for: k + 'a', class: 'label' }, 'What it is for'),
    h('input', { id: k + 'a', 'data-k': k + 'a', class: 'wide', value: d.text, maxlength: 300, oninput: (e) => { d.text = e.target.value } }),
    board ? null : [h('label', { for: k + 'p', class: 'label' }, 'Inside'),
      h('select', { id: k + 'p', onchange: (e) => { d.parent = e.target.value } }, h('option', { value: '' }, '(a board of its own)'), ...tops.map((b) => h('option', { value: b.id, selected: d.parent === b.id ? '' : null }, b.name)))],
    h('label', { for: k + 'o', class: 'label' }, 'Order (lower first)'),
    h('input', { id: k + 'o', 'data-k': k + 'o', type: 'number', value: d.order, oninput: (e) => { d.order = e.target.value } }),
    h('label', { for: k + 's', class: 'label' }, 'Slow mode: seconds one person waits between posts here (0: off)'),
    h('input', { id: k + 's', 'data-k': k + 's', type: 'number', min: 0, value: d.slow, oninput: (e) => { d.slow = e.target.value } }),
    h('div', { class: 'row-end' }, board ? confirmButton('rmb' + board.id, 'Remove board', () => act(async () => { await f.removeBoard(board.id); location.hash = '#/' })) : null, h('button', { class: 'btn' }, board ? 'Save' : 'Make board'))))
}

function mentionsPage () {
  const seen = mentionView.seenAtOpen ?? 0
  const items = mentionView.items
  return windowBox('Mentions',
    h('div', { class: 'thread' },
      h('p', { class: 'small' }, 'Posts where someone wrote ＠' + nameOf(me.identity) + '. New ones are marked.'),
      items.length
        ? h('ol', { class: 'list' }, ...items.map((m) => {
          const rec = data.comments.find((c) => c.id === m.on) || data.threads.find((t) => t.id === m.on)
          const threadId = rec?.type === 'comment' ? rec.thread : rec?.id
          const t = data.threads.find((x) => x.id === threadId)
          const isNew = m.stamp > seen
          return h('li', { class: 'row' },
            h('span', { class: 'mark', 'aria-label': isNew ? 'new' : null }, isNew ? '■' : ' '),
            h('div', { class: 'grow' },
              h('div', { class: 'meta' }, byline(m.author), h('span', {}, ago(m.stamp)), t ? h('span', {}, 'in ', h('a', { href: '#/t/' + t.id }, t.title)) : null),
              h('p', { class: 'snippet' }, rec ? plain(rec.text, (k) => names.get(k)?.name || null).slice(0, 200) : '(not here yet, or deleted)')))
        }))
        : h('p', {}, mentionView.complete ? 'Nobody mentioned you yet.' : 'Loading…')),
    status(`${items.length} mentions`, online()))
}

function markMentionsSeen () {
  const latest = mentionView.items[0]?.stamp
  if (latest && (mine.mentions ?? 0) < latest) {
    mine.mentions = latest
    f.markMentionsSeen(latest).catch(say)
  }
}

function youPage () {
  /** @type {Person} */
  const p = names.get(me.identity) || {}
  const d = draft('you')
  if (d.text === '' && p.name && !d.touched) d.text = p.name
  if (!ui.iconDraft) ui.iconDraft = new Uint8Array(icon.valid(p.icon) ? p.icon : icon.fromKey(me.identity))
  const bits = ui.iconDraft
  const grid = h('div', { class: 'grid', role: 'group', 'aria-label': 'Your icon, 16 by 16' })
  for (let y = 0; y < icon.SIZE; y++) {
    for (let x = 0; x < icon.SIZE; x++) {
      grid.append(h('button', { type: 'button', class: 'px', 'aria-label': `pixel ${x + 1}, ${y + 1}`, 'aria-pressed': String(!!icon.get(bits, x, y)), onclick: () => { icon.set(bits, x, y, !icon.get(bits, x, y)); schedule() } }))
    }
  }
  const preview = h('span', { class: 'icon big-icon', 'aria-hidden': 'true' })
  preview.innerHTML = `<svg viewBox="0 0 16 16" width="32" height="32" shape-rendering="crispEdges"><path fill="currentColor" d="${icon.path(bits)}"/></svg>`
  return windowBox('You',
    h('div', { class: 'thread' },
      h('form', { onsubmit: (e) => { e.preventDefault(); act(async () => { await f.setName(d.text); say('Name saved.') }) } },
        h('label', { for: 'you-name', class: 'label' }, 'Your name in this forum'),
        h('input', { id: 'you-name', 'data-k': 'you-name', value: d.text, maxlength: 40, oninput: (e) => { d.text = e.target.value; d.touched = true } }),
        ' ', h('button', { class: 'btn' }, 'Save name')),
      h('p', { class: 'small' }, 'Your key: ' + me.identity),
      h('h3', {}, 'Your icon'),
      h('div', { class: 'icon-edit' }, grid, h('div', {}, preview,
        h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => { ui.iconDraft = icon.fromKey(me.identity); schedule() } }, 'Made from my key')),
        h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => { ui.iconDraft = new Uint8Array(icon.BYTES); schedule() } }, 'Clear')),
        h('p', {}, h('button', { type: 'button', class: 'btn', onclick: () => act(async () => { await f.setIcon(new Uint8Array(bits)); say('Icon saved.') }) }, 'Save icon')))),
      followsList()),
    status('Read state, sort, follows and mentions seen stay on your devices', online()))
}

function followsList () {
  const mineHere = follows.filter((x) => x.place === at)
  /** @param {Follow} x */
  const label = (x) => x.where?.board ? 'Board ' + (data.boards.find((b) => b.id === /** @type {{ board: string }} */ (x.where).board)?.name || '(removed)') : 'Posts of ' + nameOf(/** @type {string} */ (x.by))
  /** @param {Follow} x @param {boolean} popup */
  const setPopup = (x, popup) => act(async () => {
    const { id, ...rest } = x
    await site.notifications.follow({ ...rest, popup })
    await site.notifications.unfollow(id)
    await loadFollows()
  })
  return [h('h3', {}, 'You follow'),
    mineHere.length
      ? h('ul', { class: 'members' }, ...mineHere.map((x) => h('li', { class: 'row' },
        h('span', { class: 'grow' }, label(x)),
        h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: x.popup ? '' : null, onchange: (e) => setPopup(x, e.target.checked) }), ' Popup'),
        h('button', { class: 'link', onclick: () => act(async () => { await site.notifications.unfollow(x.id); await loadFollows() }) }, 'Unfollow'))))
      : h('p', { class: 'small' }, 'Nothing yet: Follow is on a board\'s page and next to each member.')]
}

function membersPage () {
  const list = (ui.members || []).filter((m) => m.role || m.banned)
  const admin = ADMINS.has(me.role)
  const mod = MODERATORS.has(me.role)
  const inv = ui.invite
  return windowBox('Members',
    h('div', { class: 'thread' },
      applyBox(), queueBox(), admin ? settingsBox() : null,
      info?.link ? h('div', { class: 'invite' }, h('h3', {}, 'Link of this forum'),
        h('p', { class: 'small' }, 'It is public: anyone who pastes this link into Hyperscape\'s address field joins, with no invite.'),
        h('input', { id: 'public-link', class: 'wide', readonly: '', 'aria-label': 'Link of this forum', value: info.link, onfocus: (e) => e.target.select() })) : null,
      admin ? h('div', { class: 'invite' },
        h('h3', {}, 'Invite someone'),
        h('p', { class: 'small' }, 'They paste the link into Hyperscape\'s address field. Someone with the right to let people in must be online then.'),
        h('div', { class: 'row-end start' },
          h('button', { class: 'btn', onclick: () => act(async () => { ui.invite = { link: await f.invite({ uses: 1 }), uses: 1 } }) }, 'Invite one person'),
          h('button', { class: 'link', onclick: () => act(async () => { ui.invite = { link: await f.invite({ uses: 10 }), uses: 10 } }) }, 'A link for 10 people')),
        inv ? [h('label', { for: 'invite-link', class: 'label' }, `Invite link (${inv.uses === 1 ? 'one person' : inv.uses + ' people'}): select it and copy`),
          h('input', { id: 'invite-link', class: 'wide', readonly: '', value: inv.link, onfocus: (e) => e.target.select() }),
          h('button', { class: 'link', onclick: () => act(async () => { inv.qr = (await site.qr('invite', inv.link)).svg }) }, 'Show QR'),
          inv.qr ? h('img', { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(inv.qr), alt: 'QR code of the invite link', width: 220, height: 220 }) : null] : null) : null,
      h('h3', {}, `${list.length} members`),
      ui.members === null ? h('p', {}, 'Loading…') : h('ul', { class: 'members' }, ...list.map((m) => h('li', { class: 'row' },
        byline(m.identity),
        h('span', { class: 'small' }, shortKey(m.identity)),
        h('span', { class: 'grow' }),
        m.you ? null : followPerson(m.identity),
        m.banned ? h('span', { class: 'small' }, 'banned') : admin && !m.you && m.role !== 'owner'
          ? h('select', { 'aria-label': 'Role of ' + nameOf(m.identity), onchange: (e) => act(async () => { await f.setRole(m.identity, e.target.value); await loadMembers() }) },
            ...['member', 'moderator', 'admin'].map((r) => h('option', { value: r, selected: m.role === r ? '' : null }, r)))
          : h('span', { class: 'small' }, m.role),
        mod && !m.you && m.role !== 'owner'
          ? (m.banned
              ? h('button', { class: 'link', onclick: () => act(async () => { await f.unban(m.identity); await loadMembers() }) }, 'Unban')
              : confirmButton('ban' + m.identity, 'Ban', () => act(async () => { await f.ban(m.identity, 'banned from the forum'); await loadMembers(); await suggestSecure() })))
          : null)))),
    status(`${list.length} members`, online()))
}

/** What the person who can't post yet sees and does. */
function applyBox () {
  const c = ctx()
  if (c.access.mode !== 'apply' || !raw.complete.verdicts) return null
  const s = standing(c, me.identity)
  if (s.state === 'accepted') return null
  const d = draft('apply')
  return h('div', { class: 'invite' }, h('h3', {}, 'Apply to write'),
    s.state === 'pending' ? h('p', { role: 'status' }, 'You applied ' + ago(/** @type {number} */ (s.since)) + '. A moderator will answer; you can read meanwhile.')
      : [s.state === 'refused' ? h('p', { role: 'status' }, 'Your application was refused' + (s.reason ? ': ' + s.reason : '') + '. You can apply again ' + inTime(/** @type {number} */ (s.until) - Date.now()) + '.')
        : h('p', { class: 'small' }, 'Anyone can read here. To post, tell the moderators in a few words why you want to.'),
      s.state === 'refused' ? null : h('form', { onsubmit: (e) => { e.preventDefault(); act(async () => { await f.apply(d.text); delete drafts.apply; say('Sent. A moderator will answer.') }) } },
        h('label', { for: 'apply-text', class: 'label' }, 'Your message'),
        h('textarea', { id: 'apply-text', 'data-k': 'apply-text', rows: 3, maxlength: 1000, class: 'text', oninput: (e) => { d.text = e.target.value } }, d.text),
        h('div', { class: 'row-end' }, h('button', { class: 'btn' }, 'Apply to write')))])
}

/** The applications for moderators to answer. */
function queueBox () {
  const c = ctx()
  if (c.access.mode !== 'apply' || !MODERATORS.has(me.role)) return null
  const list = queue(c)
  return h('div', { class: 'invite' }, h('h3', {}, 'Applications (' + list.length + ')'),
    list.length ? h('ul', { class: 'list' }, ...list.map((a) => {
      const d = draft('q' + a.who)
      return h('li', { class: 'row apply' },
        h('div', { class: 'grow' }, byline(a.who), h('span', { class: 'small' }, ' ' + ago(a.stamp)), h('p', { class: 'snippet' }, a.text || '(no message)'),
          h('input', { class: 'wide', 'data-k': 'q' + a.who, 'aria-label': 'Reason (optional) for ' + nameOf(a.who), placeholder: 'A reason, if you like', maxlength: 500, value: d.text, oninput: (e) => { d.text = e.target.value } })),
        h('button', { class: 'btn', onclick: () => act(async () => { await f.decide(a.who, true, d.text); delete drafts['q' + a.who] }) }, 'Approve'),
        h('button', { class: 'link', onclick: () => act(async () => { await f.decide(a.who, false, d.text); delete drafts['q' + a.who] }) }, 'Refuse'))
    })) : h('p', { class: 'small' }, 'Nobody is waiting.'))
}

/** Who can join and post, and the limits for new people: for admins. */
function settingsBox () {
  const now = access()
  const s = ui.settings || (ui.settings = { ...now })
  const open = !!info?.public
  /** @param {string} k @param {string} label @param {keyof Access} field @param {number} min */
  const num = (k, label, field, min) => h('label', { class: 'small' }, label + ' ',
    h('input', { type: 'number', min, 'data-k': k, 'aria-label': label, style: 'width:5em', value: s[field], oninput: (e) => { Object.assign(s, { [field]: Math.max(min, Math.floor(Number(e.target.value)) || 0) }) } }))
  const save = () => act(async () => {
    if (s.mode !== 'private' && !open) { await f.makePublic(); info = await hyper.info() }
    await f.setAccess(s, now.mode)
    ui.settings = null
    say('Saved.')
  })
  return h('div', { class: 'invite' }, h('h3', {}, 'Who can join and post'),
    h('div', { class: 'modes', role: 'radiogroup', 'aria-label': 'Access to this forum' }, ...MODES.map((m) => h('label', { class: 'small' },
      h('input', { type: 'radio', name: 'access-mode', disabled: m === 'private' && open ? '' : null, checked: s.mode === m ? '' : null, onchange: () => { s.mode = m; schedule() } }), ' ' + MODE_TEXT[m]))),
    open ? h('p', { class: 'small' }, 'A public forum stays open to read for good: it can be set to apply, but not made private again.') : null,
    s.mode === 'private' ? h('p', { class: 'small' }, 'Only people with an invite join. No limits on posting.') : [
      h('p', {}, num('acc-rate', 'A new person may post', 'rate', 0), ' ', num('acc-window', 'times in', 'windowMin', 1), ' minutes (0 times: no limit).'),
      h('p', {}, num('acc-new', 'Someone counts as new for', 'newDays', 0), ' days after their first post.'),
      h('p', {}, h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: s.holdLinks ? '' : null, onchange: (e) => { s.holdLinks = e.target.checked } }), ' Posts with a link from a new person wait for a moderator')),
      s.mode === 'apply' ? h('p', {}, num('acc-delay', 'A refused person can apply again after', 'applyDelayH', 0), ' hours.') : null,
      h('p', { class: 'small' }, 'Slow mode is set for each board, in its Edit board page.'),
      h('p', { class: 'small', role: 'note' }, 'These limits are checked by every copy of the forum app: a modified app can still send a post, but nobody\'s forum app shows it.')],
    h('div', { class: 'row-end' }, s.mode !== 'private' && !open
      ? confirmButton('go-public', 'Make public for good and save', save)
      : h('button', { class: 'btn', onclick: save }, 'Save')))
}

async function startPage () {
  const root = site
  /** @type {JoinForm & { forums: Forum[] | null, official: string | null, modes: { [key: string]: Mode } }} */
  const s = { forums: null, official: null, modes: {}, name: '', mode: 'private', link: '', error: '', busy: false }
  /** @param {string} key */
  const open = (key) => { location.search = '?instance=' + key }
  /** @param {() => Promise<unknown>} fn */
  const run = async (fn) => {
    s.busy = true
    s.error = ''
    paint()
    try { await fn() } catch (e) { const err = /** @type {Hyper.Failure} */ (e); s.error = (err.code === 'NOT_ALLOWED' ? 'Not allowed: ' : '') + err.message }
    s.busy = false
    paint()
  }
  /** @param {Forum} i */
  const forumRow = (i) => h('li', { class: 'row' },
    h('a', { href: '?instance=' + i.key, class: 'grow' }, i.name || shortKey(i.key)),
    h('span', { class: 'small' }, (i.role || 'not a member yet') + ' · ' + MODE_SHORT[s.modes[i.key] || (i.public ? 'public' : 'private')]))
  function paint () {
    const official = s.official && !(s.forums || []).some((i) => i.key === s.official) ? s.official : null
    app.replaceChildren(h('div', { class: 'desk' }, windowBox('Forums',
      h('div', { class: 'thread' },
        h('h3', {}, 'Your forums'),
        s.forums === null ? h('p', {}, 'Loading…') : s.forums.length ? h('ul', { class: 'members' }, ...s.forums.map(forumRow)) : h('p', { class: 'small' }, 'None yet.'),
        official ? h('p', {}, h('a', { href: '?instance=' + official }, 'The official Hyperscape forum')) : null,
        ...joinForms(s, run, open)),
      status('Forums made with this app', ''))))
  }
  paint()
  s.forums = await root.instances.list()
  paint()
  for (const i of s.forums) {
    const r = await root.instance(i.key).query('access').latest(LIMITS.access).catch(() => ({ items: [] }))
    s.modes[i.key] = accessOf(r.items, i.public).mode
  }
  s.official = (await root.query('official').latest(1).catch(() => ({ items: [] }))).items[0]?.instance || null
  paint()
}

/** @returns {R[]} */
function held () {
  return [...raw.threads, ...raw.comments].filter((r) => refused.get(r.id)?.why === 'held' && r.stamp).sort((a, b) => b.stamp - a.stamp)
}

function moderationPage () {
  if (!MODERATORS.has(me.role)) return windowBox('Moderation', h('p', { class: 'pad' }, 'For moderators.'))
  const reports = ui.reports
  const hidden = ui.hidden
  /** @param {R} rec */
  const titleOf = (rec) => rec.type === 'thread' ? rec.title : plain(rec.text, (k) => names.get(k)?.name || null).slice(0, 120)
  /** @param {R} rec */
  const threadOf = (rec) => rec.type === 'thread' ? rec.id : rec.thread
  return windowBox('Moderation',
    h('div', { class: 'thread' },
      h('p', {}, h('button', { class: 'link', onclick: loadModeration }, 'Read again')),
      h('h3', {}, 'Reports'),
      reports === null ? h('p', {}, 'Loading…') : reports.length ? h('ul', { class: 'list' }, ...reports.map((it) => h('li', { class: 'row' },
        h('div', { class: 'grow' },
          it.record ? h('a', { href: '#/t/' + threadOf(it.record) }, titleOf(it.record)) : h('span', {}, '(gone)'),
          h('div', { class: 'meta' }, h('span', {}, `${it.count} ${it.count === 1 ? 'report' : 'reports'}`), ...it.reports.map((r) => h('span', {}, nameOf(r.by) + ': ' + (r.reason || '…'))))),
        it.record ? h('button', { class: 'link', onclick: () => act(async () => { await f.hide(it.on, 'after a report'); await loadModeration() }) }, 'Hide') : null,
        h('button', { class: 'link', onclick: () => act(async () => { for (const r of it.reports) await f.dismiss(r); await loadModeration() }) }, 'Dismiss')))) : h('p', {}, 'No report.'),
      held().length ? [h('h3', {}, 'Waiting for a look'),
        h('p', { class: 'small' }, 'New people\'s posts with a link wait here: only you and the author see them until you let them through.'),
        h('ul', { class: 'list' }, ...held().map((rec) => h('li', { class: 'row' },
          h('div', { class: 'grow' }, h('span', {}, titleOf(rec)), h('div', { class: 'meta' }, byline(rec.author), h('span', {}, ago(rec.stamp)))),
          h('button', { class: 'link', onclick: () => act(() => f.release(rec.id)) }, 'Let through'),
          confirmButton('hold' + rec.id, 'Hide', () => act(() => f.hide(rec.id, 'held link'))))))] : null,
      h('h3', {}, 'Hidden'),
      hidden === null ? h('p', {}, 'Loading…') : hidden.length ? h('ul', { class: 'list' }, ...hidden.map((rec) => h('li', { class: 'row' },
        h('div', { class: 'grow' }, h('span', {}, titleOf(rec)), h('div', { class: 'meta' }, byline(rec.author), h('span', {}, ago(rec.stamp)))),
        h('button', { class: 'link', onclick: () => act(async () => { await f.reveal(rec.id); await loadModeration() }) }, 'Show again')))) : h('p', {}, 'Nothing hidden.')),
    status('Moderators see reports; members only see that someone reported', online()))
}

/** @param {() => Promise<unknown>} fn */
async function act (fn) {
  try {
    await fn()
  } catch (err) {
    say(/** @type {Hyper.Failure} */ (err))
  }
  schedule()
}

/** @param {string | Hyper.Failure} what */
function say (what) {
  notice = typeof what === 'string' ? what : (what.code === 'NOT_ALLOWED' ? 'Not allowed: ' : '') + what.message
  schedule()
}

/**
 * @param {string} tag
 * @param {{ [name: string]: string | number | boolean | null | undefined | ((e: any) => void) } | null} [attrs]
 *   attribute values, `value`, and on* listeners (each gets its event: input, change, submit...)
 * @param {...unknown} children nodes, text and lists of them; null, undefined and false are left out
 */
function h (tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), /** @type {EventListener} */ (v))
    else if (k === 'value') /** @type {HTMLInputElement} */ (el).value = /** @type {string} */ (v)
    else el.setAttribute(k, /** @type {string} */ (v))
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c))
  return el
}

