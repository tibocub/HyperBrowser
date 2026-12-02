// Hyper Files: the shell of the file manager. Sidebar, top bar, the screens, the side panel; the data comes
// only from the adapter (lib/api.js).

import { connect, errorText } from './lib/api.js'
import { h, fill } from './lib/dom.js'
import { icon } from './lib/icon.js'
import { initials, sizeText, fileKind, search, createHistory } from './lib/logic.js'
import { createActivity } from './lib/activity.js'
import { createFiles } from './lib/files.js'
import { createTransfers, meterButton, jobList, transferPanel } from './lib/transfers.js'
import { createSide, inviteDialog, rolesDialog, activityList } from './lib/people.js'
import { createHome, createBin, createSettings, helpDialog } from './lib/pages.js'
import { folderTree } from './lib/tree.js'
import { ask, modal, actions, popMenu, menuUnder, narrow } from './lib/ui.js'

/** @typedef {import('./lib/api.js').Space} Space */

/** The long guide: a page of the official site (shell/preset.json, preset:hb). */
const GUIDE = 'hyper://8cbbhekq5b34o49ottfk85agmaudp4fe7ixfsown8zmp9gwfxino/files.html'
const ROUTES = ['home', 'files', 'bin', 'settings']

const api = connect({ mock: { latency: Number(new URLSearchParams(location.search).get('latency') ?? 120) } })
/** @type {Space[]} */
let spaces = []
/** @type {Space | null} */
let space = null
let route = 'home'
/** @param {string} k */
const load = (k) => { try { return localStorage.getItem('files.' + k) } catch { return null } }
/** @param {string} k @param {string} v */
const store = (k, v) => { try { localStorage.setItem('files.' + k, v) } catch { /* private window */ } }

/** @type {Map<string, string>} the folder tree's path -> folder id, for the space shown */
let folderIds = new Map()
const nameOf = (/** @type {string} */ identity) => members.get(identity) ?? ''
/** @type {Map<string, string>} */
let members = new Map()

const activity = createActivity(api, (key) => spaces.find((s) => s.key === key)?.name ?? key)
const say = (/** @type {string} */ text) => activity.log({ icon: 'check', kind: 'info', text })
const transfers = createTransfers(api)

// ---------------------------------------------------------------- the parts
const files = createFiles({
  api, say, nameOf, invite: () => invite(), help: () => helpDialog(pages),
  onFolders (trail, children) {
    /** @param {string[]} names */
    const key = (names) => names.join('/')
    for (const c of children) folderIds.set(key([...trail.map((t) => t.name), c.name]), c.id)
    trail.forEach((t, i) => folderIds.set(key(trail.slice(0, i + 1).map((x) => x.name)), t.id))
    tree.set([...folderIds.keys()])
    tree.select(pathOf(current.folder))
    drawNav()
  },
  onFolder (s, id) { current.folder = id; tree.select(pathOf(id)); persist(); arrive({ space: s, folder: id }); drawNav() }
})
const current = { folder: '' }
/** @param {string} id */
const pathOf = (id) => [...folderIds].find(([, v]) => v === id)?.[0] ?? null

const side = createSide({ api, activity, space: () => space, invite: () => invite(), manage: () => rolesDialog(api, /** @type {Space} */ (space), undefined, () => side.refresh()), all: () => showActivity() })
/** @type {import('./lib/pages.js').PagesCtx} */
const pages = {
  api, say, nameOf, activity, guide: () => GUIDE, spaces: () => spaces, space: () => space,
  open: (key, folder, select) => openSpace(key, folder, select),
  createSpace: () => createSpace(), joinSpace: () => joinSpace(), reload: () => reloadSpaces()
}
const home = createHome(pages)
const bin = createBin(pages)
const settings = createSettings(pages)
const views = { home, files, bin, settings }

// ---------------------------------------------------------------- sidebar
const brand = h('div', { class: 'brand' }, icon('swarm', 2), h('span', { class: 'brand-name' }, 'files'), h('span', { class: 'hb-badge' }, 'alpha'))
const switcher = h('button', { type: 'button', class: 'switcher', 'aria-haspopup': 'menu', onclick: () => spaceMenu() })
const navButtons = /** @type {Array<[string, string, string]>} */ ([['home', 'Home', 'home'], ['files', 'Files', 'folder'], ['bin', 'Bin', 'bin']])
  .map(([r, label, ic]) => h('button', { type: 'button', class: 'navitem', 'data-route': r, onclick: () => go(r) }, icon(ic, 1), h('span', null, label)))
const treeBox = h('div', { class: 'treebox' })
const tree = folderTree(treeBox, { label: 'Folders', open: (path) => { const id = folderIds.get(path); if (id && space) { go('files', false); files.show(space, id); closeDrawers() } } })
const newFolderBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'New folder', title: 'New folder', onclick: () => { go('files'); files.newFolder() } }, icon('plus'))
const storageLine = h('div', { class: 'storage' })
const settingsBtn = h('button', { type: 'button', class: 'navitem', 'data-route': 'settings', onclick: () => go('settings') }, icon('settings'), h('span', null, 'Settings'))
const helpBtn = h('button', { type: 'button', class: 'navitem', onclick: () => helpDialog(pages) }, icon('help'), h('span', null, 'Help'))
const sidebar = h('aside', { class: 'hb-sidebar', 'aria-label': 'Sidebar' }, brand, switcher,
  h('nav', { 'aria-label': 'Main' }, ...navButtons),
  h('div', { class: 'section-label' }, h('h3', null, 'Folders'), newFolderBtn), treeBox,
  h('div', { class: 'sidefoot' }, storageLine, settingsBtn, helpBtn))
// drop a dragged entry on a folder of the tree to move it there
treeBox.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('application/x-hf-ids') && /** @type {Element} */ (e.target).closest('[data-path]')) e.preventDefault() })
treeBox.addEventListener('drop', (e) => {
  const row = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-path]'))
  const ids = e.dataTransfer?.getData('application/x-hf-ids')
  const to = row && folderIds.get(/** @type {string} */ (row.dataset.path))
  if (to && ids) { e.preventDefault(); files.moveInto(JSON.parse(ids), to) }
})

async function drawStorage () {
  try {
    const s = await api.storage()
    fill(storageLine, h('span', { class: 'storage-top' }, h('span', null, 'Local storage'), h('span', null, sizeText(s.free) + ' free')),
      h('progress', { class: 'hb-progress', max: s.total, value: s.total - s.free, 'aria-label': `${Math.round(100 * (s.total - s.free) / s.total)}% of local storage used` }))
  } catch { fill(storageLine) }
}

function drawSwitcher () {
  fill(switcher, h('span', { class: 'hb-avatar' }, space ? space.name.slice(0, 1) : '?'),
    h('span', { class: 'copy' }, h('span', { class: 'title' }, space ? space.name : 'No space'), h('span', { class: 'meta' }, space ? `${space.members} member${space.members === 1 ? '' : 's'} · ${space.role}` : 'Make or join one')), icon('down'))
  switcher.setAttribute('aria-label', `Space: ${space ? space.name : 'none'}. Switch space`)
}

function spaceMenu () {
  popMenu([...spaces.map((s) => ({ label: (s.key === space?.key ? '✓ ' : '   ') + s.name + (s.state === 'offline' ? ' (offline)' : ''), run: () => openSpace(s.key, undefined, undefined, route === 'home' ? 'home' : undefined) })),
    null, { label: 'Create a space', run: () => createSpace() }, { label: 'Join a space', run: () => joinSpace() }], { ...anchor(switcher), label: 'Spaces', back: switcher })
}
/** @param {HTMLElement} b */
const anchor = (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.bottom + 2 } }

function createSpace () {
  return ask({ title: 'New space', label: 'Name', ok: 'Create', hint: 'A private space for your files. Invite people once it exists.', run: async (v) => { const s = await api.create(v); await reloadSpaces(); say(`Made ${s.name}`); openSpace(s.key) } })
}
function joinSpace () {
  return ask({ title: 'Join a space', label: 'Invite code', ok: 'Join', hint: 'Paste the code someone sent you.', run: async (v) => { const s = await api.join(v.trim()); await reloadSpaces(); say(`Joined ${s.name}`); openSpace(s.key) } })
}
function invite () { if (space) return inviteDialog(api, space, undefined, () => side.refresh()) }

// ---------------------------------------------------------------- top bar
const menuBtn = h('button', { type: 'button', class: 'icon-btn only-narrow', 'aria-label': 'Menu', 'aria-expanded': 'false', onclick: () => toggleDrawer('sidebar') }, icon('menu'))
const searchInput = h('input', { type: 'text', role: 'searchbox', 'aria-label': 'Search in this space', placeholder: 'Search files', autocomplete: 'off', spellcheck: false })
const results = h('div', { class: 'hb-popover results', hidden: true, role: 'listbox', 'aria-label': 'Search results' })
const searchBox = h('div', { class: 'searchbox' }, icon('search'), searchInput, h('kbd', { 'aria-hidden': 'true' }, 'Ctrl K'), results)
const bell = h('button', { type: 'button', class: 'icon-btn bell', 'aria-haspopup': 'dialog', onclick: () => showActivity() }, icon('bell'), h('span', { class: 'dot-count', hidden: true }))
const deviceBtn = h('button', { type: 'button', class: 'devicebtn', 'aria-haspopup': 'menu', onclick: () => popMenu([{ label: 'This device: ' + deviceName, disabled: true, run () {} }, null, { label: 'Settings', run: () => go('settings') }, { label: 'How it works', run: () => helpDialog(pages) }], { ...anchor(deviceBtn), label: 'Device', back: deviceBtn }) })
const peopleBtn = h('button', { type: 'button', class: 'icon-btn only-medium', 'aria-label': 'People', 'aria-expanded': 'false', onclick: () => toggleDrawer('side') }, icon('people'))
let deviceName = 'Laptop'

// Back, Forward and Up over the places visited (a space and a folder, Home too), not the browser's history
const places = createHistory()
let walking = false // a step through the history is not a new place
/** @param {import('./lib/logic.js').Place} p */
function arrive (p) { if (!walking) places.visit(p) }
/** @param {import('./lib/logic.js').Place | null} p */
async function walk (p) {
  if (!p) return
  walking = true
  try { if (p.folder && p.space) await openSpace(p.space, p.folder); else if (p.space) await openSpace(p.space, undefined, undefined, 'home'); else go('home') } finally { walking = false; drawNav() }
}
const goUp = () => { const up = route === 'files' ? files.parent : null; if (up && space) openSpace(space.key, up) }
/** @param {string} label @param {string} ic @param {() => void} run */
const navBtn = (label, ic, run) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick: run }, icon(ic))
const backBtn = navBtn('Back (Alt+Left)', 'back', () => walk(places.back()))
const forwardBtn = navBtn('Forward (Alt+Right)', 'forward', () => walk(places.forward()))
const upBtn = navBtn('Up one folder', 'up', goUp)
function drawNav () {
  backBtn.disabled = !places.canBack
  forwardBtn.disabled = !places.canForward
  upBtn.disabled = !(route === 'files' && space && files.folder && files.folder !== space.key)
}
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  e.preventDefault()
  walk(e.key === 'ArrowLeft' ? places.back() : places.forward())
})
// the mouse's side buttons (3 back, 4 forward)
document.addEventListener('mouseup', (e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); walk(e.button === 3 ? places.back() : places.forward()) } })
const navGroup = h('div', { class: 'navbtns', role: 'group', 'aria-label': 'Navigate' }, backBtn, forwardBtn, upBtn)
const topbar = h('header', { class: 'topbar' }, menuBtn, navGroup, searchBox, h('div', { class: 'topactions' }, peopleBtn, meterButton(transfers, () => showTransfers()), bell, deviceBtn))

function drawBell () {
  const n = activity.unread
  const dot = /** @type {HTMLElement} */ (bell.querySelector('.dot-count'))
  dot.hidden = !n
  dot.textContent = n > 9 ? '9+' : String(n)
  bell.setAttribute('aria-label', n ? `Notifications, ${n} new` : 'Notifications')
}
activity.subscribe(drawBell)

async function drawDevice () {
  try { deviceName = (await api.settings()).deviceName } catch { /* keep the old */ }
  fill(deviceBtn, h('span', { class: 'hb-avatar' }, initials(deviceName)), icon('down'))
  deviceBtn.setAttribute('aria-label', `This device: ${deviceName}. Menu`)
}

function showTransfers () {
  return modal('Transfers', (close) => [transferPanel(transfers), actions(h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close'))])
}

function showActivity () {
  activity.markRead()
  return modal('Activity', (close) => [
    jobList(transfers),
    h('div', { class: 'scrollbox' }, activityList(activity.items, { limit: 100 })),
    actions(h('button', { type: 'button', onclick: () => { activity.clear(); close() } }, 'Clear'), h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close'))])
}

// search: walks `list` folder by folder in the current space; nothing is indexed
const stopper = { aborted: false }
let stop = stopper
let searchTimer = 0
searchInput.addEventListener('input', () => {
  stop.aborted = true
  clearTimeout(searchTimer)
  if (!searchInput.value.trim()) { results.hidden = true; return }
  searchTimer = window.setTimeout(runSearch, 200)
})
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { stop.aborted = true; results.hidden = true; searchInput.value = '' }
  if (e.key === 'ArrowDown') { e.preventDefault(); /** @type {HTMLElement | null} */ (results.querySelector('button'))?.focus() }
})
results.addEventListener('keydown', (e) => {
  const all = /** @type {HTMLElement[]} */ ([...results.querySelectorAll('button')])
  const i = all.indexOf(/** @type {HTMLElement} */ (document.activeElement))
  if (e.key === 'ArrowDown') all[i + 1]?.focus()
  else if (e.key === 'ArrowUp') (all[i - 1] ?? searchInput).focus()
  else if (e.key === 'Escape') { results.hidden = true; searchInput.focus() }
  else return
  e.preventDefault()
})
document.addEventListener('mousedown', (e) => { if (!searchBox.contains(/** @type {Node} */ (e.target))) results.hidden = true })

async function runSearch () {
  if (!space) return
  const s = space
  stop = { aborted: false }
  const mine = stop
  const q = searchInput.value
  /** @type {HTMLElement[]} */
  const rows = []
  const status = h('p', { class: 'hint', role: 'status' }, 'Searching…')
  const draw = () => fill(results, ...rows, status)
  results.hidden = false
  draw()
  try {
    const r = await search((folder, o) => api.list(s.key, folder, o), s.key, q, {
      stop: mine, max: 50,
      onHit: (e, path) => {
        rows.push(h('button', { type: 'button', role: 'option', class: 'hit', onclick: () => { results.hidden = true; openSpace(s.key, e.parent, e.id) } },
          icon(e.kind === 'folder' ? 'folder' : fileKind(e.name)), h('span', { class: 'copy' }, h('span', { class: 'title' }, e.name), h('span', { class: 'meta' }, [s.name, ...path].join(' / ')))))
        if (rows.length <= 12) draw()
      },
      onStep: (n) => { status.textContent = `Searching… ${n.toLocaleString('en')} checked` }
    })
    if (mine.aborted) return
    status.textContent = rows.length ? `${rows.length} found${r.hits.length >= 50 ? ' (the first 50)' : ''}${r.complete ? '' : '; some devices are offline, so there may be more'}` : `Nothing called “${q}” in ${s.name}${r.complete ? '' : ' (some devices are offline)'}`
    draw()
  } catch (err) { if (!mine.aborted) { status.textContent = errorText(err); draw() } }
}

// ---------------------------------------------------------------- the layout
const view = h('div', { class: 'view' }, files.el, home.el, bin.el, settings.el)
const content = h('main', { class: 'hb-content' }, topbar, view, jobList(transfers))
const nav = h('nav', { class: 'hb-nav', 'aria-label': 'Main' },
  h('button', { type: 'button', 'data-route': 'home', onclick: () => go('home') }, icon('home'), h('span', null, 'Home')),
  h('button', { type: 'button', 'data-route': 'files', onclick: () => go('files') }, icon('folder'), h('span', null, 'Files')),
  h('button', { type: 'button', class: 'plus', 'aria-label': 'New', onclick: () => { go('files'); popMenu([{ label: 'New folder', run: () => files.newFolder() }, { label: 'Join a space', run: () => joinSpace() }, { label: 'New space', run: () => createSpace() }], { label: 'New' }) } }, icon('plus')),
  h('button', { type: 'button', onclick: () => showActivity() }, icon('bell'), h('span', null, 'Activity')),
  h('button', { type: 'button', 'aria-expanded': 'false', onclick: () => toggleDrawer('side') }, icon('people'), h('span', null, 'People')))
const root = h('div', { id: 'app', class: 'hb-panels' }, sidebar, content, side.el, nav)
document.getElementById('app')?.replaceWith(root)
side.el.querySelector('.side-head')?.append(h('button', { type: 'button', class: 'icon-btn only-medium', 'aria-label': 'Close people', onclick: () => closeDrawers() }, icon('close')))

/** @param {'sidebar' | 'side'} which */
function toggleDrawer (which) {
  const el = which === 'sidebar' ? sidebar : side.el
  const open = !el.classList.contains('is-open')
  closeDrawers()
  if (!open) return
  el.classList.add('is-open')
  for (const b of [menuBtn, peopleBtn]) b.setAttribute('aria-expanded', String((b === menuBtn) === (which === 'sidebar')))
  nav.querySelector('button:last-child')?.setAttribute('aria-expanded', String(which === 'side'))
  const first = /** @type {HTMLElement | null} */ (el.querySelector('button, [tabindex="0"]'))
  first?.focus()
}
function closeDrawers () {
  const was = sidebar.classList.contains('is-open') ? menuBtn : side.el.classList.contains('is-open') ? peopleBtn : null
  sidebar.classList.remove('is-open'); side.el.classList.remove('is-open')
  for (const b of [menuBtn, peopleBtn, /** @type {HTMLElement} */ (nav.lastElementChild)]) b.setAttribute('aria-expanded', 'false')
  if (was && (sidebar.contains(document.activeElement) || side.el.contains(document.activeElement))) (narrow() ? menuBtn : was).focus()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (sidebar.classList.contains('is-open') || side.el.classList.contains('is-open'))) closeDrawers()
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInput.focus(); searchInput.select() }
})
// a tap on the content while a drawer is over it closes the drawer
content.addEventListener('click', () => { if (sidebar.classList.contains('is-open') || side.el.classList.contains('is-open')) closeDrawers() }, true)
matchMedia('(width < 1100px)').addEventListener('change', closeDrawers)

// ---------------------------------------------------------------- routes
/** @param {string} r @param {boolean} [refresh] */
function go (r, refresh = true) {
  route = r
  for (const name of ROUTES) views[/** @type {keyof typeof views} */ (name)].el.hidden = name !== r
  for (const b of root.querySelectorAll('[data-route]')) {
    if (b.getAttribute('data-route') === r) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  closeDrawers()
  drawDevice()
  if (refresh && space && (r === 'home' || r === 'files')) arrive({ space: space.key, folder: r === 'home' ? '' : current.folder })
  drawNav()
  if (refresh && r !== 'files') /** @type {{ refresh: () => void }} */ (views[/** @type {'home' | 'bin' | 'settings'} */ (r)]).refresh()
  persist()
}

function persist () {
  store('route', route)
  if (space) store('space', space.key)
  try { history.replaceState(null, '', '#' + [route, space?.key, route === 'files' ? current.folder : ''].map((x) => encodeURIComponent(x ?? '')).filter(Boolean).join('/')) } catch { /* a sandboxed frame */ }
}

/** Show a folder of a space (the top by default) on the Files screen. @param {string} key @param {string} [folder] @param {string} [select] @param {string} [then] */
async function openSpace (key, folder, select, then = 'files') {
  const s = spaces.find((x) => x.key === key)
  if (!s) return
  const changed = s.key !== space?.key
  space = s
  if (changed) { folderIds = new Map(); tree.set([]); await loadMembers(); side.refresh(); seedTree() }
  drawSwitcher()
  searchInput.placeholder = 'Search in ' + s.name
  if (then === 'home') { go('home'); return }
  go('files', false)
  await files.show(s, folder ?? (changed ? s.key : s.key), select)
}

/** The tree starts with the top folders of the space; it learns the rest as folders are opened. */
async function seedTree () {
  if (!space) return
  try { const top = (await api.list(space.key, space.key)).items.filter((e) => e.kind === 'folder'); for (const e of top) folderIds.set(e.name, e.id); tree.set([...folderIds.keys()]); tree.select(pathOf(current.folder)) } catch { /* the space can't be listed now: the Files screen says so */ }
}

async function loadMembers () {
  if (!space) return
  try { members = new Map((await api.members(space.key)).map((m) => [m.identity, m.you ? 'You' : m.name || 'Member ' + m.identity.slice(0, 4)])) } catch { members = new Map() }
}

async function reloadSpaces () {
  spaces = await api.spaces()
  if (space) space = spaces.find((s) => s.key === space?.key) ?? spaces[0] ?? null
  drawSwitcher()
}
api.on('spaces', () => reloadSpaces().then(() => { if (route === 'home') home.refresh() }))
api.on('members', () => reloadSpaces().then(loadMembers))
api.on('change', drawStorage)

// ---------------------------------------------------------------- start
const [fromRoute, fromSpace, fromFolder] = location.hash.slice(1).split('/').map(decodeURIComponent)
await reloadSpaces()
await drawDevice()
drawStorage()
drawBell()
if (!space) space = spaces.find((s) => s.key === (fromSpace || load('space'))) ?? spaces[0] ?? null
drawSwitcher()
if (space) { searchInput.placeholder = 'Search in ' + space.name; await loadMembers(); side.refresh() }
const start = ROUTES.includes(fromRoute) ? fromRoute : 'home'
if (space) seedTree()
if (start === 'files' && space) { files.setSpace(space); await openSpace(space.key, fromFolder || undefined) } else go(start)
