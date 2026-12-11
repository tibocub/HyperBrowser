// The Files screen: breadcrumbs, filters, list and grid with virtual scrolling (a window of rows of the pages
// `list` gave so far), selection, menus, drag to move, drop to upload, fetch progress with cancel.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { availability, filterEntries, sortEntries, windowRows, sizeText, timeText, initials, fileKind, viewKind, nameError, errorText, codeOf, whoText, PAGE } from './logic.js'
import { writeReason } from './rules.js'
import { learn } from './permissions.js'
import { openViewer } from './viewer.js'
import { canManage } from './people.js'
import { ask, confirmBox, modal, actions, popMenu, menuUnder, onContextMenu, toast, narrow, note, doButton } from './ui.js'
const KEEP_SCAN = 2000 // files looked at to tell whether a folder is kept

/** @typedef {import('./logic.js').Entry} Entry */
/** @typedef {import('./logic.js').Filter} Filter */
/** @typedef {import('./logic.js').SortKey} SortKey */
/** @typedef {import('./api.js').Space} Space */
/** @typedef {import('./api.js').Api} Api */
/**
 * @typedef {object} FilesCtx
 * @property {Api} api
 * @property {(text: string) => void} say a line for the activity log
 * @property {(identity: string) => string} nameOf
 * @property {() => Space[]} spaces the spaces held, for choosing where to copy or move to
 * @property {() => void} invite
 * @property {() => void} help
 * @property {(trail: Array<{ id: string, name: string }>, children: Array<{ id: string, name: string }>) => void} onFolders the sidebar tree hears the folders seen
 * @property {(space: string, folder: string) => void} onFolder the folder shown changed
 * @property {(ids: Set<string>) => void} onRules the folders seen that carry a rule
 * @property {(folder: { id: string, name: string }) => void} permissions the permissions dialog of a folder
 * @property {(target: { id: string, name: string, kind: 'file' | 'folder', parent: string }) => void} history
 * @property {(folder: { id: string, name: string }) => void} revert
 */

// a phone keeps its rows shorter: the room is the screen's
const rowPx = () => (narrow() ? 64 : 72)
const TILE_W = 196
const TILE_H = 212
const NOT_EDITOR = 'You can read this space but not change it.'

/** @param {string} key @param {string} fallback */
const saved = (key, fallback) => { try { return localStorage.getItem('files.' + key) ?? fallback } catch { return fallback } }
/** @param {string} key @param {string} v */
const save = (key, v) => { try { localStorage.setItem('files.' + key, v) } catch { /* private window */ } }

/** @param {FilesCtx} ctx */
export function createFiles (ctx) {
  const { api } = ctx
  /** @type {Space} */
  let space = /** @type {Space} */ ({})
  let folder = ''
  /** @type {Array<{ id: string, name: string }>} */
  let trail = []
  /** @type {Entry[]} */
  let items = []
  let complete = true
  let loading = true
  /** @type {unknown} */
  let error = null
  let hasMore = true
  let token = 0 // a new folder makes the pages still on their way stale
  /** @type {Filter} */
  let filter = /** @type {Filter} */ (saved('filter', 'all'))
  /** @type {{ key: SortKey, dir: 1 | -1 }} */
  let sort = JSON.parse(saved('sort', '{"key":"name","dir":1}'))
  let view = saved('view', 'list')
  /** @type {Entry[]} */
  let shown = []
  /** @type {Map<string, number>} */
  let index = new Map()
  /** @type {Set<string>} */
  let sel = new Set()
  /** @type {string | null} */
  let cursor = null
  /** @type {string | null} */
  let anchor = null
  /** @type {Map<string, { done: number, size: number }>} */
  const progress = new Map()
  let perRow = 1
  /** @type {string[] | null} */
  let downloading = null

  /** Whether the person writes in this folder (the space's roles and the nearest rule) and, when not, the one line why. */
  let rights = { allowed: true, reason: '' }
  let rightsToken = 0
  /** @type {Map<string, { minRole?: string | null } | null>} the rule set on each folder seen (null: none): the lock markers */
  const ruled = new Map()
  /** @type {Set<string>} the starred entries of this space (the person's own marks) */
  let starred = new Set()
  const canEdit = () => space.role !== 'reader' && rights.allowed
  const noWrite = () => rights.reason || NOT_EDITOR
  const currentFolder = () => ({ id: folder, name: trail.length ? trail[trail.length - 1].name : space.name })

  // ---- the parts of the screen
  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Folder path' })
  const title = h('h1')
  const sub = h('p', { class: 'sub' })
  const shareBtn = h('button', { type: 'button', onclick: () => ctx.invite() }, icon('share'), h('span', null, 'Share'))
  const permBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Permissions of this folder', title: 'Permissions of this folder', onclick: () => ctx.permissions(currentFolder()) }, icon('lock'))
  const histBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'History of this folder', title: 'History of this folder', onclick: () => ctx.history({ ...currentFolder(), kind: 'folder', parent: space.key }) }, icon('history'))
  const reason = h('p', { class: 'sub reason', role: 'status', hidden: true })
  const newBtn = h('button', { type: 'button', class: 'primary', 'aria-haspopup': 'menu', onclick: () => newMenu(newBtn) }, icon('plus'), h('span', null, 'New'))
  const chipBtns = /** @type {Array<[Filter, string]>} */ ([['all', 'All'], ['device', 'On this device'], ['unavailable', 'Unavailable']]).map(([f, label]) =>
    h('button', { type: 'button', class: 'hb-chip', 'aria-pressed': String(f === filter), onclick: () => setFilter(f) }, label))
  const sortBtn = h('button', { type: 'button', class: 'sortbtn', 'aria-haspopup': 'menu', onclick: () => sortMenu() })
  const segBtns = ['list', 'grid'].map((v) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === view), tabindex: v === view ? 0 : -1, 'aria-label': v === 'list' ? 'List view' : 'Grid view', title: v === 'list' ? 'List view' : 'Grid view', onclick: () => setView(v) }, icon(v)))
  const banner = h('div', { class: 'banner', hidden: true, role: 'status' })
  const thead = h('div', { class: 'thead hb-row', role: 'presentation' })
  const win = h('div', { class: 'win' })
  const inner = h('div', { class: 'inner' }, win)
  const scroller = h('div', { class: 'scroller', role: 'listbox', tabindex: 0, 'aria-label': 'Files', 'aria-multiselectable': 'true' }, inner)
  const state = h('div', { class: 'state' })
  const dropText = h('p', null, 'Drop to add to this folder')
  const drop = h('div', { class: 'dropzone', hidden: true }, icon('upload', 4), dropText)
  const table = h('div', { class: 'table' }, thead, scroller, state, drop)
  // the footer shows the actions of what is selected, so the list keeps its place; the note otherwise
  const foot = h('div', { class: 'footnote' })
  const footNote = () => [icon('swarm'), h('span', null, 'File records stay in the space. Bytes move directly between people who hold them.'),
    h('button', { type: 'button', class: 'linkish', onclick: () => ctx.help() }, 'How it works')]
  fill(foot, ...footNote())
  const el = h('section', { class: 'files', 'aria-label': 'Files' },
    h('div', { class: 'f-head' }, h('div', { class: 'f-titles' }, crumbs, title, sub, reason), h('div', { class: 'f-actions' }, shareBtn, histBtn, permBtn, newBtn)),
    h('div', { class: 'viewbar' }, h('div', { class: 'hb-chips', role: 'group', 'aria-label': 'Show' }, ...chipBtns), h('div', { class: 'viewopts' }, sortBtn, h('div', { class: 'hb-seg', role: 'radiogroup', 'aria-label': 'View', onkeydown: viewKeys }, ...segBtns))),
    banner, table, foot)

  // ---- data
  /** @param {Entry[]} list */
  const note2 = (list) => ctx.onFolders(trail, list.filter((e) => e.kind === 'folder'))

  async function loadPage () {
    if (!hasMore) return
    const my = token
    const after = items[items.length - 1]?.id
    hasMore = false // one page on its way at a time
    try {
      const page = await api.list(space.key, folder, { after, limit: PAGE })
      if (my !== token) return
      items = items.concat(page.items)
      complete = page.complete
      hasMore = page.items.length === PAGE
      error = null
      note2(page.items)
      markRules()
      markStars()
    } catch (err) {
      if (my !== token) return
      error = err
      hasMore = false
    }
    loading = false
    // while pages follow at once, sorting everything after each would cost more than the loading: every tenth
    if (!(eagerNow() && hasMore && items.length > PAGE && (items.length / PAGE) % 10)) { derive(); paint(true) }
    pump()
  }

  /** Name order comes from the server, a page at a time, when asked for; any other order needs them all. */
  const eagerNow = () => sort.key !== 'name' || sort.dir !== 1 || filter !== 'all'

  function pump () {
    if (!hasMore || error) return
    if (eagerNow() || scroller.scrollTop + scroller.clientHeight * 3 > inner.offsetHeight) loadPage()
  }

  function derive () {
    shown = sortEntries(filterEntries(items, filter), sort.key, sort.dir)
    index = new Map(shown.map((e, i) => [e.id, i]))
    for (const id of [...sel]) if (!index.has(id)) sel.delete(id)
  }

  /** Reload quietly: what's shown stays until the new pages arrive. */
  async function refresh () {
    const my = ++token
    const keep = Math.max(PAGE, Math.min(items.length, 500))
    try {
      /** @type {Entry[]} */
      let all = []
      /** @type {boolean} */
      let more = true
      let comp = true
      while (more && all.length < keep) {
        const page = await api.list(space.key, folder, { after: all[all.length - 1]?.id, limit: PAGE })
        if (my !== token) return
        all = all.concat(page.items)
        more = page.items.length === PAGE
        comp = page.complete
      }
      items = all; hasMore = more; complete = comp; error = null
      note2(all)
    } catch (err) { if (my === token) error = err }
    if (my !== token) return
    loading = false // it took over from a load that a sync event interrupted: that one returns without saying it is done
    derive()
    paint(true)
    pump()
  }

  /** @param {Space} s @param {string} [id] @param {string} [selectId] */
  async function show (s, id = s.key, selectId) {
    space = s
    folder = id
    token++
    items = []; shown = []; index = new Map(); sel = new Set(); cursor = null; anchor = null
    complete = true; loading = true; error = null; hasMore = true
    progress.clear()
    scroller.scrollTop = 0
    ctx.onFolder(s.key, id)
    trail = await ancestors(s.key, id)
    drawHead()
    drawState()
    refreshRights()
    await loadPage()
    if (selectId) {
      // it may be on a page not loaded yet: load them until it is
      while (hasMore && !items.some((e) => e.id === selectId)) await loadPage()
      if (index.has(selectId)) { sel = new Set([selectId]); cursor = anchor = selectId; scrollTo(selectId) }
      paint(true)
    }
  }

  /** @param {string} id the folder a rule is set on @returns {Promise<string>} */
  async function nameFor (id) {
    if (id === space.key) return space.name
    return trail.find((t) => t.id === id)?.name ?? (await api.get(space.key, id)).name
  }

  // On opening a folder and when people or rules change: the controls grey out, with one line saying why.
  async function refreshRights () {
    const my = ++rightsToken
    let next = { allowed: space.role !== 'reader', reason: space.role === 'reader' ? NOT_EDITOR : '' }
    try {
      const [allowed, r] = await Promise.all([api.canWrite(space.key, folder), api.folderRule(space.key, folder)])
      const where = r.effective ? await nameFor(r.effective.folder) : ''
      if (r.effective) learn(r.effective.folder, where, r.effective)
      next = { allowed, reason: writeReason({ allowed, effective: r.effective, reader: space.role === 'reader' }, where) }
    } catch { /* keep the space's role as the answer */ }
    if (my !== rightsToken) return
    rights = next
    drawHead(); drawState(); paint(true)
  }

  /** The star markers: asked with each page, since another device of the person may have starred since. */
  async function markStars () {
    const my = token
    try {
      const mine = new Set((await api.starred()).filter((s) => s.space === space.key).map((s) => s.entry.id))
      if (my !== token || (mine.size === starred.size && [...mine].every((id) => starred.has(id)))) return
      starred = mine
      paint(true)
    } catch { /* no marks shown: the files are still there */ }
  }

  /** @param {Entry[]} list */
  async function star (list) {
    const on = !list.every((e) => starred.has(e.id))
    try {
      for (const e of list) await api.star(space.key, e.id, on)
      for (const e of list) on ? starred.add(e.id) : starred.delete(e.id)
      paint(true)
      ctx.say(on ? `Starred ${list.length === 1 ? list[0].name : list.length + ' items'}` : 'Star removed')
    } catch (err) { toast(errorText(err), { error: true }) }
  }

  /** The lock markers: which of the folders seen carry a rule. Asked once per folder until the rules change. */
  async function markRules () {
    const my = token
    const todo = items.filter((e) => e.kind === 'folder' && !ruled.has(e.id)).slice(0, PAGE)
    if (!todo.length) return
    await Promise.all(todo.map((e) => api.folderRule(space.key, e.id).then((r) => { ruled.set(e.id, r.rule); if (r.rule) learn(e.id, e.name, r.rule) }, () => {})))
    if (my !== token) return
    ctx.onRules(new Set([...ruled].filter(([, r]) => r).map(([id]) => id)))
    paint(true)
  }

  /** @param {string} s @param {string} id */
  async function ancestors (s, id) {
    /** @type {Array<{ id: string, name: string }>} */
    const out = []
    try { for (let at = id; at && at !== s; ) { const e = await api.get(s, at); out.unshift({ id: e.id, name: e.name }); at = e.parent } } catch { /* the folder is gone: show what we have */ }
    return out
  }

  // ---- the header
  function drawHead () {
    const go = (/** @type {string} */ id) => show(space, id)
    fill(crumbs, h('button', { type: 'button', class: 'crumb', 'data-folder': space.key, onclick: () => go(space.key) }, space.name),
      ...trail.flatMap((t, i) => [icon('right'), i === trail.length - 1
        ? h('span', { class: 'crumb', 'aria-current': 'page' }, t.name)
        : h('button', { type: 'button', class: 'crumb', 'data-folder': t.id, onclick: () => go(t.id) }, t.name)]))
    for (const c of crumbs.querySelectorAll('[data-folder]')) dropTarget(/** @type {HTMLElement} */ (c), /** @type {string} */ (/** @type {HTMLElement} */ (c).dataset.folder))
    title.textContent = trail.length ? trail[trail.length - 1].name : space.name
    drawSub()
    newBtn.disabled = !canEdit()
    newBtn.title = canEdit() ? '' : noWrite()
    reason.hidden = canEdit()
    if (!canEdit()) fill(reason, icon('lock'), h('span', null, noWrite()))
    dropText.textContent = canEdit() ? 'Drop to add to this folder' : noWrite()
    const label = { name: 'Name', size: 'Size', mtime: 'Last modified' }[sort.key]
    fill(sortBtn, h('span', { class: 'sortname' }, label), icon(sort.dir === 1 ? 'down' : 'up'))
    sortBtn.setAttribute('aria-label', `Sort by ${label}, ${sort.dir === 1 ? 'ascending' : 'descending'}`)
    drawThead()
  }

  function drawSub () {
    const devices = new Set()
    for (const e of items) for (const hd of e.holders) devices.add(hd.device)
    const n = items.length
    sub.textContent = loading ? 'Loading…' : `${n.toLocaleString('en')}${hasMore ? '+' : ''} item${n === 1 ? '' : 's'}${devices.size ? ` · held on ${devices.size} device${devices.size === 1 ? '' : 's'}` : ''}`
  }

  function drawThead () {
    thead.hidden = view !== 'list'
    /** @param {SortKey} key @param {string} label */
    const col = (key, label) => h('button', { type: 'button', class: 'th', 'aria-sort': sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none', onclick: () => setSort(key) },
      label, sort.key === key && icon(sort.dir === 1 ? 'down' : 'up'))
    fill(thead, col('name', 'Name'), col('size', 'Size'), col('mtime', 'Modified'), h('span', { class: 'th' }, 'Available from'), h('span'))
  }

  /** @param {Filter} f */
  function setFilter (f) {
    filter = f
    save('filter', f)
    chipBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((['all', 'device', 'unavailable'])[i] === f)))
    derive(); drawState(); paint(true); pump()
  }
  /** @param {SortKey} key */
  function setSort (key) {
    sort = sort.key === key ? { key, dir: /** @type {1 | -1} */ (-sort.dir) } : { key, dir: /** @type {1 | -1} */ (key === 'mtime' ? -1 : 1) }
    save('sort', JSON.stringify(sort))
    drawHead(); derive(); paint(true); pump()
  }
  /** @param {string} v */
  function setView (v) {
    view = v
    save('view', v)
    segBtns.forEach((b, i) => { const on = ['list', 'grid'][i] === v; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1 })
    drawThead(); paint(true)
  }
  /** Arrows move the choice, as in any radio group. @param {KeyboardEvent} ev */
  function viewKeys (ev) {
    const to = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[/** @type {'ArrowLeft'} */ (ev.key)]
    if (!to) return
    ev.preventDefault()
    const next = segBtns[(segBtns.findIndex((b) => b.tabIndex === 0) + to + segBtns.length) % segBtns.length]
    next.click(); next.focus()
  }

  function sortMenu () {
    /** @type {Array<[SortKey, string]>} */
    const keys = [['name', 'Name'], ['size', 'Size'], ['mtime', 'Last modified']]
    menuUnder(sortBtn, keys.map(([k, label]) => ({ label: (sort.key === k ? (sort.dir === 1 ? '▲ ' : '▼ ') : '   ') + label, run: () => setSort(k) })), 'Sort by')
  }

  // ---- the states in place of rows
  function drawState () {
    const names = filterEntries(items, filter)
    state.hidden = true
    banner.hidden = true
    scroller.hidden = false
    if (loading) { state.hidden = false; fill(state, h('p', { class: 'hb-empty', role: 'status' }, 'Loading files…')); scroller.hidden = true } else if (error) {
      scroller.hidden = true
      state.hidden = false
      const offline = codeOf(error) === 'NOT_AVAILABLE'
      fill(state, h('div', { class: 'hb-empty', role: 'alert' }, icon(offline ? 'swarm' : 'warning', 3),
        h('h3', null, offline ? 'Nobody is online' : 'Couldn\'t read this folder'),
        h('p', null, offline ? `Everyone who holds ${space.name} is offline. Its files show up here when one of them comes back.` : errorText(error)),
        h('button', { type: 'button', onclick: () => { loading = true; hasMore = true; items = []; token++; drawState(); loadPage() } }, 'Try again')))
    } else if (!names.length) {
      scroller.hidden = true
      state.hidden = false
      fill(state, filter !== 'all' && items.length
        ? h('div', { class: 'hb-empty' }, h('h3', null, filter === 'device' ? 'Nothing here is on this device' : 'Everything here is reachable'), h('p', null, filter === 'device' ? 'Open a file to bring it onto this device.' : 'Every file has a copy on a device that is online.'), h('button', { type: 'button', onclick: () => setFilter('all') }, 'Show all'))
        : h('div', { class: 'hb-empty' }, icon('folder', 3), h('h3', null, 'This folder is empty'), h('p', null, canEdit() ? 'Drop files here, or use New to add some.' : noWrite())))
    }
    if (!loading && !error && !complete) {
      banner.hidden = false
      fill(banner, icon('warning'), h('span', null, 'Some files may be missing: devices that hold more of this folder are offline.'))
    }
  }

  // ---- rows
  const you = () => ctx.nameOf('me')

  /** @param {Entry} e */
  function pile (e) {
    if (e.kind === 'folder') return h('span')
    const av = availability(e)
    if (av === 'unavailable') return h('span', { class: 'hb-badge unavail', title: 'No device that holds this is online' }, icon('warning'), 'Unavailable')
    const ids = [...new Map(e.holders.map((x) => [x.identity ?? x.device, x])).values()]
    const label = 'Available from ' + ids.map((x) => (x.path ? 'this device' : ctx.nameOf(x.identity ?? '') || x.name) + (x.online ? '' : ' (offline)')).join(', ')
    return h('span', { class: 'hb-avatars', role: 'img', 'aria-label': label, title: label },
      ...ids.slice(0, 3).map((x) => h('span', { class: 'hb-avatar' + (x.online ? '' : ' off') }, x.path ? icon('device') : initials(ctx.nameOf(x.identity ?? '') || x.name))),
      ids.length > 3 && h('span', { class: 'hb-avatar more' }, '+' + (ids.length - 3)))
  }

  /** @param {string} id */
  function bar (id) {
    const p = progress.get(id)
    if (!p) return null
    const pct = p.size ? Math.floor(100 * p.done / p.size) : 0
    return h('span', { class: 'fetch' }, h('progress', { class: 'hb-progress', max: 100, value: pct, 'aria-label': `Downloading, ${pct}%` }), h('span', { class: 'pct' }, pct + '%'),
      h('button', { type: 'button', class: 'cancel', 'aria-label': 'Cancel download', title: 'Cancel download', onclick: (/** @type {Event} */ ev) => { ev.stopPropagation(); api.cancel(id) } }, icon('close')))
  }

  /** @param {Entry} e @param {number} i */
  function rowFor (e, i) {
    const on = sel.has(e.id)
    const grid = view === 'grid'
    const meta = e.kind === 'folder' ? timeText(e.mtime) : [sizeText(e.size), timeText(e.mtime)].filter(Boolean).join(' · ')
    const more = h('button', { type: 'button', class: 'more', tabindex: -1, 'aria-label': 'Actions for ' + e.name, 'aria-haspopup': 'menu',
      onclick: (/** @type {MouseEvent} */ ev) => { ev.stopPropagation(); const r = more.getBoundingClientRect(); selectOnly(e.id); entryMenu(r.left, r.bottom + 2, e) } }, icon('more'))
    const rule = e.kind === 'folder' ? ruled.get(e.id) : null
    const name = h('div', { class: 'name' }, icon(e.kind === 'folder' ? 'folder' : fileKind(e.name), grid ? 4 : 2),
      h('div', { class: 'copy' }, h('span', { class: 'title' }, e.name, starred.has(e.id) && h('span', { class: 'star', role: 'img', title: 'Starred', 'aria-label': 'Starred' }, icon('star')), rule && h('span', { class: 'lock', role: 'img', title: whoText(rule.minRole ?? null) + ' can change files here', 'aria-label': whoText(rule.minRole ?? null) + ' can change files here' }, icon('lock'))), h('span', { class: 'meta' }, meta), bar(e.id)))
    const row = h('div', {
      class: (grid ? 'tile' : 'frow hb-row') + (e.id === cursor ? ' is-cursor' : '') + (availability(e) === 'unavailable' ? ' hb-dim' : ''), id: 'e-' + CSS.escape(e.id), role: 'option', 'aria-selected': String(on), 'data-id': e.id, 'data-i': i, draggable: canEdit(),
      'aria-label': e.name + (e.kind === 'folder' ? ', folder' : ', ' + sizeText(e.size)) + (availability(e) === 'unavailable' ? ', unavailable' : '')
    }, ...(grid ? [name, h('div', { class: 'tile-foot' }, pile(e)), more]
      : [name, h('span', { class: 'size' }, e.kind === 'folder' ? '' : sizeText(e.size)), h('span', { class: 'mod' }, timeText(e.mtime)), pile(e), more]))
    if (e.kind === 'folder') dropTarget(row, e.id)
    return row
  }

  /** @param {boolean} [force] */
  function paint (force = false) {
    drawSub()
    drawFoot()
    if (force) drawState()
    if (scroller.hidden) return
    const grid = view === 'grid'
    perRow = grid ? Math.max(1, Math.floor((scroller.clientWidth - 8) / TILE_W)) : 1
    const rowH = grid ? TILE_H : rowPx()
    const w = windowRows(shown.length, perRow, rowH, scroller.scrollTop, scroller.clientHeight || 600)
    const key = [w.start, w.end, view, perRow].join()
    if (!force && key === paint.last) return
    paint.last = key
    inner.style.height = Math.ceil(shown.length / perRow) * rowH + 'px'
    win.style.top = w.before + 'px'
    win.className = 'win' + (grid ? ' is-grid' : '')
    win.style.setProperty('--per', String(perRow))
    win.style.setProperty('--rowh', rowH + 'px')
    win.replaceChildren(...shown.slice(w.start, w.end).map((e, i) => rowFor(e, w.start + i)))
    if (cursor) scroller.setAttribute('aria-activedescendant', 'e-' + CSS.escape(cursor))
    else scroller.removeAttribute('aria-activedescendant')
    // the end of what's loaded is near: ask for more
    if (hasMore && w.end >= shown.length - perRow * 12) pump()
  }
  /** @type {string} */
  paint.last = ''

  scroller.addEventListener('scroll', () => requestAnimationFrame(() => paint()), { passive: true })
  new ResizeObserver(() => paint(true)).observe(scroller)

  /** @param {string} id */
  function scrollTo (id) {
    const i = index.get(id)
    if (i === undefined) return
    const rowH = view === 'grid' ? TILE_H : rowPx()
    const top = Math.floor(i / perRow) * rowH
    if (top < scroller.scrollTop) scroller.scrollTop = top
    else if (top + rowH > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + rowH - scroller.clientHeight
  }

  // ---- selection
  /** @param {string} id */
  function selectOnly (id) { sel = new Set([id]); cursor = anchor = id; paint(true) }
  /** @param {string} id @param {{ ctrl?: boolean, shift?: boolean }} how */
  function pick (id, { ctrl, shift }) {
    if (shift && anchor && index.has(anchor)) {
      const [a, b] = [index.get(anchor) ?? 0, index.get(id) ?? 0].sort((x, y) => x - y)
      sel = new Set(shown.slice(a, b + 1).map((e) => e.id))
    } else if (ctrl || sel.size > 0 && touchy()) {
      if (sel.has(id)) sel.delete(id)
      else sel.add(id)
      anchor = id
    } else { sel = new Set([id]); anchor = id }
    cursor = id
    paint(true)
  }
  const selected = () => shown.filter((e) => sel.has(e.id))
  /** A phone or a tablet: a tap opens, until something is selected, then it toggles. */
  const touchy = () => narrow() || matchMedia('(pointer: coarse)').matches

  function drawFoot () {
    if (!sel.size) { fill(foot, ...footNote()); foot.removeAttribute('role'); return }
    const list = selected()
    foot.setAttribute('role', 'toolbar')
    foot.setAttribute('aria-label', 'Selected items')
    fill(foot, h('span', { class: 'count' }, `${sel.size} selected`),
      downloading
        ? h('button', { type: 'button', onclick: () => api.cancel(downloading?.[0] ?? '') }, 'Cancel download') // one stop for all its ids
        : h('button', { type: 'button', onclick: () => download(list) }, 'Download'),
      h('button', { type: 'button', disabled: !canEdit(), title: canEdit() ? '' : noWrite(), onclick: () => moveDialog(list) }, 'Move'),
      h('button', { type: 'button', disabled: !canEdit(), title: canEdit() ? '' : noWrite(), onclick: () => removeDialog(list) }, 'Delete'),
      h('button', { type: 'button', onclick: () => { sel.clear(); paint(true) } }, 'Clear'))
  }

  // A long press with a finger selects the row (a tap then toggles). Chromium sends a contextmenu at about the same
  // moment: `held` drops it and the click that ends the press, so neither opens a menu or the entry.
  let hold = 0
  let held = false
  let from = [0, 0]
  const letGo = () => clearTimeout(hold)
  scroller.addEventListener('pointerdown', (ev) => {
    held = false
    letGo()
    const row = ev.pointerType === 'touch' ? /** @type {HTMLElement | null} */ (/** @type {Element} */ (ev.target).closest('[data-id]')) : null
    const id = row?.dataset.id
    if (!id) return
    from = [ev.clientX, ev.clientY]
    hold = window.setTimeout(() => { held = true; if (!sel.has(id)) pick(id, { ctrl: true }) }, 450)
  })
  scroller.addEventListener('pointermove', (ev) => { if (Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) > 10) letGo() })
  for (const t of ['pointerup', 'pointercancel', 'scroll']) scroller.addEventListener(t, letGo)
  scroller.addEventListener('click', (ev) => {
    const row = /** @type {HTMLElement | null} */ (/** @type {Element} */ (ev.target).closest('[data-id]'))
    if (!row) { if (!ev.ctrlKey && !ev.shiftKey) { sel.clear(); paint(true) } return }
    const e = shown[Number(row.dataset.i)]
    if (held) { held = false; return }
    if (touchy() && sel.size === 0 && !ev.ctrlKey && !ev.shiftKey) { openEntry(e); return }
    pick(e.id, { ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey })
    // not a `dblclick` listener: the first click redraws the rows, so the browser has no second click on the same row to double
    if (ev.detail === 2 && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey) openEntry(e)
  })
  scroller.addEventListener('keydown', (ev) => {
    if (ev.target !== scroller || !shown.length) return
    const at = cursor ? (index.get(cursor) ?? 0) : -1
    const step = ev.key === 'ArrowDown' ? perRow : ev.key === 'ArrowUp' ? -perRow : ev.key === 'ArrowRight' && perRow > 1 ? 1 : ev.key === 'ArrowLeft' && perRow > 1 ? -1 : 0
    /** @param {number} i */
    const to = (i) => { const j = Math.max(0, Math.min(shown.length - 1, i)); const id = shown[j].id; cursor = id; if (ev.shiftKey) pick(id, { shift: true }); else if (!ev.ctrlKey) { sel = new Set([id]); anchor = id } scrollTo(id); paint(true) }
    if (step) to(at + step)
    else if (ev.key === 'Home') to(0)
    else if (ev.key === 'End') to(shown.length - 1)
    else if (ev.key === 'PageDown') to(at + perRow * Math.floor(scroller.clientHeight / rowPx()))
    else if (ev.key === 'PageUp') to(at - perRow * Math.floor(scroller.clientHeight / rowPx()))
    else if (ev.key === 'Enter' && cursor) openEntry(shown[index.get(cursor) ?? 0])
    else if (ev.key === ' ' && cursor) pick(cursor, { ctrl: true })
    else if ((ev.key === 'a' || ev.key === 'A') && (ev.ctrlKey || ev.metaKey)) { sel = new Set(shown.map((e) => e.id)); paint(true) }
    else if (ev.key === 'Escape') { sel.clear(); paint(true) }
    else if (ev.key === 'Delete' && sel.size && canEdit()) removeDialog(selected())
    else if (ev.key === 'F2' && cursor && canEdit()) renameDialog(shown[index.get(cursor) ?? 0])
    else return
    ev.preventDefault()
  })
  // Clicking anywhere that is not a row, a control or a menu lets go of the selection (the list's own void included)
  document.addEventListener('click', (ev) => {
    if (!sel.size || !el.isConnected || !(ev.target instanceof Element) || ev.ctrlKey || ev.shiftKey || ev.metaKey) return
    if (ev.target.closest('[data-id], button, a, input, select, textarea, label, .footnote, .hb-menu, .hb-dialog, .hb-sheet, dialog') || !ev.target.isConnected) return
    sel.clear(); paint(true)
  })
  // The menu key has no pointer, so it opens the menu of the cursor's row; a right click on empty space never does
  let viaKey = false
  scroller.addEventListener('keydown', () => { viaKey = true }, true)
  scroller.addEventListener('pointerdown', () => { viaKey = false }, true)
  onContextMenu(scroller, (x, y, target) => {
    if (held) return
    const row = /** @type {HTMLElement | null} */ (target.closest('[data-id]'))
    const e = row ? shown[Number(row.dataset.i)] : (viaKey && cursor ? shown[index.get(cursor) ?? 0] : undefined)
    if (!e) { popMenu(newItems(), { x, y, label: 'New' }); return }
    if (!sel.has(e.id)) selectOnly(e.id)
    entryMenu(x, y, e)
  })

  // ---- menus
  function newItems () {
    const why = canEdit() ? undefined : noWrite()
    return [
      { label: 'Upload files', icon: 'upload', disabled: !canEdit(), why, run: () => add('files') },
      { label: 'Upload folder', icon: 'upload', disabled: !canEdit(), why, run: () => add('folder') },
      { label: 'New folder', icon: 'newFolder', disabled: !canEdit(), why, run: () => newFolder() }
    ]
  }
  /** @param {HTMLElement} btn */
  const newMenu = (btn) => menuUnder(btn, newItems(), 'New')

  /** @param {number} x @param {number} y @param {Entry} e */
  async function entryMenu (x, y, e) {
    const list = sel.has(e.id) && sel.size > 1 ? selected() : [e]
    const many = list.length > 1
    const kept = await pinnedIds()
    const unkeep = await keptAll(list, kept)
    const why = canEdit() ? undefined : noWrite()
    const here = e.holders.some((hd) => hd.path)
    const synced = e.kind === 'folder' && !many ? (await api.links().catch(() => [])).find((l) => l.space === space.key && l.folder === e.id) : undefined
    popMenu([
      { label: 'Open', disabled: many, run: () => openEntry(e) },
      ...(e.kind === 'file' && viewKind(e.name) && !many ? [{ label: 'Open with the system app', run: () => openSystem(e) }] : []),
      { label: 'Select', run: () => { for (const f of list) sel.add(f.id); paint(true) } },
      { label: list.every((f) => starred.has(f.id)) ? 'Remove star' : 'Star', run: () => star(list) },
      { label: 'Show in folder', disabled: many || e.kind === 'folder' || !here, why: here || many || e.kind === 'folder' ? undefined : 'Not on this device', run: () => reveal(e) },
      { label: many ? `Download ${list.length} items` : 'Download', run: () => download(list) },
      ...(e.kind === 'folder' && !many ? [{ label: synced ? 'Synced to a folder' : 'Sync to a folder…', disabled: !!synced, why: synced ? synced.path : undefined, run: () => syncFolder(e) }] : []),
      { label: unkeep ? 'Stop keeping on this device' : 'Keep on this device', run: () => keep(list, !unkeep, kept) },
      null,
      { label: 'Rename', disabled: many || !canEdit(), why, run: () => renameDialog(e) },
      { label: many ? `Move ${list.length} items` : 'Move', disabled: !canEdit(), why, run: () => moveDialog(list) },
      { label: many ? `Copy ${list.length} items` : 'Copy', run: () => moveDialog(list, true) },
      { label: many ? `Delete ${list.length} items` : 'Delete', disabled: !canEdit(), why, run: () => removeDialog(list) },
      null,
      { label: 'History', disabled: many, run: () => ctx.history({ id: e.id, name: e.name, kind: e.kind, parent: e.parent }) },
      ...(e.kind === 'folder' && !many ? [{ label: 'Permissions…', run: () => ctx.permissions({ id: e.id, name: e.name }) }, ...(canManage(space) ? [{ label: 'Revert folder…', run: () => ctx.revert({ id: e.id, name: e.name }) }] : [])] : []),
      { label: 'Details', disabled: many, run: () => details(e) }
    ], { x, y, label: 'Actions for ' + (many ? list.length + ' items' : e.name) })
  }

  // ---- actions
  /** What this device keeps on purpose (the seed policy's pins): the ids in the open space. */
  async function pinnedIds () {
    try { return new Set((await api.seed.status({ files: true })).spaces.find((s) => s.key === space.key)?.files?.filter((f) => f.pinned).map((f) => f.id)) } catch { return new Set() }
  }
  /** The files under a folder, at most KEEP_SCAN of them: it only tells what the folder holds (a folder is pinned as a whole). @param {string} folder @returns {Promise<Entry[]>} */
  async function filesUnder (folder) {
    /** @type {Entry[]} */
    const out = []
    const todo = [folder]
    for (let at = todo.shift(); at !== undefined && out.length < KEEP_SCAN; at = todo.shift()) {
      for (let page, after; !page || page.items.length === PAGE; after = page.items[page.items.length - 1]?.id) {
        page = await api.list(space.key, at, { after, limit: PAGE })
        for (const e of page.items) { if (e.kind === 'folder') todo.push(e.id); else out.push(e) }
      }
    }
    return out
  }
  /** Kept: a file pinned, a folder whose files all are (an empty one is not). @param {Entry[]} list @param {Set<string>} kept */
  async function keptAll (list, kept) {
    try {
      for (const e of list) {
        if (e.kind === 'file') { if (!kept.has(e.id)) return false; continue }
        const inside = await filesUnder(e.id)
        if (!inside.length || !inside.every((f) => kept.has(f.id))) return false
      }
      return list.length > 0
    } catch { return false }
  }
  /** A folder is pinned as a whole (what is added later is kept too); stopping also frees the files under it pinned one by one. @param {Entry[]} list @param {boolean} on @param {Set<string>} kept */
  async function keep (list, on, kept) {
    try {
      for (const e of list) {
        if (on) { await api.seed.pin(space.key, e.id); continue }
        await api.seed.unpin(space.key, e.id)
        if (e.kind === 'folder') for (const f of await filesUnder(e.id)) if (kept.has(f.id)) await api.seed.unpin(space.key, f.id)
      }
      ctx.say(on ? `Keeping ${list.length > 1 ? list.length + ' items' : list[0].name} on this device` : 'Stopped keeping')
    } catch (err) { toast(errorText(err), { error: true }) }
  }
  /** @param {Entry} e */
  // A picture, a sound or a video opens in the viewer; the rest in the system's own app.
  /** @param {Entry} e */
  function openEntry (e) {
    if (e.kind === 'folder') { show(space, e.id); return Promise.resolve() }
    if (viewKind(e.name)) return preview(e)
    return openSystem(e)
  }

  /** @param {Entry} e */
  async function preview (e) {
    openViewer({ api, space: space.key, entries: shown, id: e.id, openWith: (x) => { openSystem(x) } })
  }

  /** @param {Entry} e */
  async function openSystem (e) {
    if (e.kind === 'folder') { show(space, e.id); return }
    if (progress.has(e.id)) return
    try {
      await api.open(space.key, e.id)
      clearBars()
      ctx.say(`Opened ${e.name}`)
    } catch (err) {
      progress.delete(e.id)
      updateBar(e.id)
      if (codeOf(err) !== 'CANCELLED') toast(`${e.name}: ${errorText(err)}`, { error: true })
    }
  }
  /** Every bar still shown is drawn again from what is known: ones whose end was not heard go away, a bar still running comes back with its next event. */
  function clearBars () { const ids = [...progress.keys()]; progress.clear(); for (const id of ids) updateBar(id) }
  /** A copy where the person chooses (the shell's dialog), not in the cache. @param {Entry[]} list */
  async function download (list) {
    const ids = list.map((e) => e.id)
    downloading = ids
    drawFoot()
    try {
      const r = await api.download(space.key, ids)
      clearBars() // the last progress event can be lost: the call ending is the truth
      toast(`Downloaded ${r.count === 1 ? '1 file' : r.count + ' files'} to ${r.path}`)
      ctx.say(`Downloaded ${list.length === 1 ? list[0].name : list.length + ' items'} to ${r.path}`)
    } catch (err) {
      for (const id of ids) { progress.delete(id); updateBar(id) }
      if (codeOf(err) !== 'CANCELLED') toast(errorText(err), { error: true })
    } finally { downloading = null; drawFoot() }
  }
  /** One folder of the space, not all of it, kept in step with a folder of this device (the shell's dialog picks it). @param {Entry} e */
  async function syncFolder (e) {
    try { await api.link(space.key, e.id); toast(`Syncing ${e.name} to a folder`); ctx.say(`Syncing ${e.name} to a folder`) } catch (err) { toast(errorText(err), { error: true }) }
  }
  /** @param {Entry} e */
  async function reveal (e) { try { await api.reveal(space.key, e.id) } catch (err) { toast(errorText(err), { error: true }) } }

  /** @param {Entry} e */
  const renameDialog = (e) => ask({
    title: 'Rename', label: 'New name', value: e.name, ok: 'Rename', select: e.kind === 'file',
    run: async (v) => { const bad = nameError(v); if (bad) throw new Error(bad); await api.rename(space.key, e.id, v.trim()); ctx.say(`Renamed ${e.name} to ${v.trim()}`); await refresh() }
  })

  function newFolder () {
    return ask({ title: 'New folder', label: 'Name', ok: 'Create', run: async (v) => { const bad = nameError(v); if (bad) throw new Error(bad); await api.mkdir(space.key, folder, v.trim()); await refresh() } })
  }

  /** @param {'files' | 'folder'} what */
  async function add (what) {
    try {
      const got = what === 'files' ? await api.addFiles(space.key, folder) : await api.addFolder(space.key, folder)
      if (got.length) toast(`Added ${got.length === 1 ? got[0].name : got.length + ' items'}`)
      await refresh()
    } catch (err) { toast(errorText(err), { error: true }) }
  }

  /** @param {Entry[]} list */
  function removeDialog (list) {
    const shared = space.members > 1
    const what = list.length === 1 ? `“${list[0].name}”` : `${list.length} items`
    return confirmBox({
      title: 'Delete ' + (list.length === 1 ? list[0].name : list.length + ' items') + '?',
      text: shared ? `${what} goes to ${space.name}'s bin. Everyone in the space sees it gone; you or an admin can restore it from Bin. Files on your devices are not touched.` : `${what} is removed from this space. Files on your devices are not touched.`,
      ok: 'Delete',
      run: async () => { for (const e of list) await api.remove(space.key, e.id); ctx.say(`Deleted ${what}`); sel.clear(); await refresh() }
    })
  }

  /** @param {string[]} ids @param {string} to */
  async function moveInto (ids, to) {
    if (!canEdit()) { toast(noWrite(), { error: true }); return }
    try {
      for (const id of ids) if (id !== to) await api.move(space.key, id, to)
      toast(ids.length === 1 ? 'Moved' : `Moved ${ids.length} items`)
      sel.clear()
      await refresh()
    } catch (err) { toast(errorText(err), { error: true }) }
  }

  /** @param {Entry[]} list */
  function moveDialog (list, copying = false) {
    return modal((copying ? 'Copy ' : 'Move ') + (list.length === 1 ? list[0].name : list.length + ' items'), (close) => {
      /** @type {Array<{ id: string, name: string }>} */
      let at = []
      // Into this space or another one where the person can write
      let target = space
      const targets = ctx.spaces().filter((s) => s.state === 'ok' && ['owner', 'admin', 'trusted', 'editor'].includes(s.role))
      const crumb = h('p', { class: 'hint' })
      const box = h('div', { class: 'picker', role: 'listbox', 'aria-label': 'Folders' })
      const err = note()
      const here = () => (at.length ? at[at.length - 1].id : target.key)
      const pickSpace = targets.length > 1 ? h('select', { 'aria-label': 'Space', onchange: (/** @type {Event} */ ev) => { target = targets.find((s) => s.key === /** @type {HTMLSelectElement} */ (ev.target).value) ?? space; at = []; load() } },
        ...targets.map((s) => h('option', { value: s.key, selected: s.key === space.key }, s.name))) : null
      async function load () {
        fill(crumb, 'Into: ' + [target.name, ...at.map((a) => a.name)].join(' / '))
        fill(box, h('p', { class: 'hint' }, 'Loading…'))
        try {
          /** @type {Entry[]} */
          let all = []
          for (let page; !page || page.items.length === PAGE; ) { page = await api.list(target.key, here(), { after: all[all.length - 1]?.id, limit: PAGE }); all = all.concat(page.items) }
          const folders = all.filter((e) => e.kind === 'folder' && !(target.key === space.key && list.some((m) => m.id === e.id)))
          fill(box, at.length ? h('button', { type: 'button', class: 'pick', onclick: () => { at.pop(); load() } }, icon('back'), '..') : null,
            ...folders.map((f) => h('button', { type: 'button', class: 'pick', onclick: () => { at.push({ id: f.id, name: f.name }); load() } }, icon('folder'), f.name)),
            !folders.length && h('p', { class: 'hint' }, 'No folders here.'))
        } catch (e) { fill(box, h('p', { role: 'alert' }, errorText(e))) }
      }
      load()
      return [pickSpace, crumb, box, err, actions(h('button', { type: 'button', onclick: () => close() }, 'Cancel'),
        doButton(copying ? 'Copy here' : 'Move here', async () => {
          const ids = list.map((e) => e.id)
          if (!copying && target.key === space.key) return moveInto(ids, here())
          await (copying ? api.copy : api.moveTo)(space.key, ids, target.key, here())
          toast(copying ? (ids.length === 1 ? 'Copied' : `Copied ${ids.length} items`) : `Moved to ${target.name}`)
          sel.clear()
          await refresh()
        }, err, { close: () => close() }))]
    })
  }

  /** @param {Entry} e */
  function details (e) {
    const here = e.holders.find((hd) => hd.path)
    return modal(e.name, (close) => [
      detailList(e, here),
      e.kind === 'file' && h('h3', null, 'Held by'),
      e.kind === 'file' && (e.holders.length
        ? h('ul', { class: 'holders' }, ...e.holders.map((hd) => h('li', null, h('span', { class: 'dot' + (hd.online ? ' on' : '') }), `${hd.path ? 'This device' : hd.name || 'Another device'}${hd.identity && hd.identity !== 'me' ? ' · ' + ctx.nameOf(hd.identity) : ''}`, h('small', null, hd.online ? ' online' : ' offline'))))
        : h('p', null, 'No device holds the bytes. The record stays in the space.')),
      actions(h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close'))
    ])
  }

  /** @param {Entry} e @param {import('./logic.js').Holder | undefined} here */
  function detailList (e, here) {
    /** @type {Array<[string, string]>} */
    const rows = [['Kind', e.kind === 'folder' ? 'Folder' : (fileKind(e.name) === 'file' ? 'File' : fileKind(e.name))]]
    if (e.size != null) rows.push(['Size', `${sizeText(e.size)} (${e.size.toLocaleString('en')} bytes)`])
    if (e.mtime) rows.push(['Modified', new Date(e.mtime).toLocaleString()])
    if (e.by) rows.push(['Changed by', ctx.nameOf(e.by.identity) || e.by.name || 'Someone'])
    rows.push(['Where', [space.name, ...trail.map((t) => t.name), e.name].join(' / ')])
    if (e.kind === 'file') rows.push(['On this device', here ? 'Yes' : 'No'])
    if (e.kind === 'file' && e.hash) rows.push(['Hash', e.hash])
    return h('dl', { class: 'details' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]))
  }

  // ---- drag to move, drop to upload
  /** @param {HTMLElement} target @param {string} id */
  function dropTarget (target, id) {
    target.addEventListener('dragover', (ev) => {
      if (!ev.dataTransfer?.types.includes('application/x-hf-ids')) return
      ev.preventDefault(); ev.stopPropagation()
      target.classList.add('is-drop')
    })
    target.addEventListener('dragleave', () => target.classList.remove('is-drop'))
    target.addEventListener('drop', (ev) => {
      target.classList.remove('is-drop')
      const ids = ev.dataTransfer?.getData('application/x-hf-ids')
      if (!ids) return
      ev.preventDefault(); ev.stopPropagation()
      moveInto(JSON.parse(ids), id)
    })
  }
  scroller.addEventListener('dragstart', (ev) => {
    const row = /** @type {HTMLElement | null} */ (/** @type {Element} */ (ev.target).closest('[data-id]'))
    if (!row || !ev.dataTransfer) return
    const id = /** @type {string} */ (row.dataset.id)
    if (!sel.has(id)) selectOnly(id)
    ev.dataTransfer.setData('application/x-hf-ids', JSON.stringify([...sel]))
    ev.dataTransfer.effectAllowed = 'move'
  })
  let depth = 0
  const files = (/** @type {DragEvent} */ ev) => !!ev.dataTransfer?.types.includes('Files')
  el.addEventListener('dragenter', (ev) => { if (files(ev)) { depth++; drop.hidden = false } })
  el.addEventListener('dragover', (ev) => { if (files(ev)) ev.preventDefault() })
  el.addEventListener('dragleave', (ev) => { if (files(ev) && --depth <= 0) { depth = 0; drop.hidden = true } })
  el.addEventListener('drop', async (ev) => {
    if (!files(ev)) return
    ev.preventDefault()
    depth = 0; drop.hidden = true
    if (!canEdit()) { toast(noWrite(), { error: true }); return }
    try {
      const got = await api.drop(space.key, folder, [...(ev.dataTransfer?.files ?? [])])
      toast(`Added ${got.length === 1 ? got[0].name : got.length + ' files'}`)
      await refresh()
    } catch (err) { toast(errorText(err), { error: true }) }
  })

  // ---- live
  /** @param {string} id */
  function updateBar (id) {
    const row = win.querySelector(`[data-id="${CSS.escape(id)}"]`)
    const e = shown[index.get(id) ?? -1]
    if (row && e) row.replaceWith(rowFor(e, index.get(id) ?? 0))
  }
  api.on('progress', (p) => {
    if (p.space !== space.key || p.phase) return // an import's: the transfers panel shows it
    const had = progress.has(p.id)
    progress.set(p.id, { done: p.done, size: p.size })
    if (p.done >= p.size) progress.delete(p.id)
    const row = win.querySelector(`[data-id="${CSS.escape(p.id)}"]`)
    const pg = row?.querySelector('progress')
    if (had && pg && p.done < p.size) {
      const pct = p.size ? Math.floor(100 * p.done / p.size) : 0
      pg.value = pct
      pg.setAttribute('aria-label', `Downloading, ${pct}%`)
      const t = row?.querySelector('.pct')
      if (t) t.textContent = pct + '%'
    } else updateBar(p.id)
  })
  api.on('sync', (e) => { if (e.action === 'cancelled' && e.space === space.key && e.id) { progress.delete(e.id); updateBar(e.id) } })
  api.on('change', (e) => { if (e.space === space.key) { refresh(); refreshRights() } })
  api.on('members', (e) => { if (e.space === space.key) { ruled.clear(); refresh().then(markRules); refreshRights() } })

  return {
    el, show, refresh, moveInto, newFolder,
    /** A rule was saved: the markers and the controls are asked again. */
    rulesChanged () { ruled.clear(); markRules(); refreshRights() },
    /** @returns {string} */
    get folder () { return folder },
    /** The folder above the one shown, or null at the top. @returns {string | null} */
    get parent () { return folder === space.key ? null : (trail[trail.length - 2]?.id ?? space.key) },
    focus () { scroller.focus() },
    /** @param {Space} s */
    setSpace (s) { space = s }
  }
}
