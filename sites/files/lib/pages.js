// The screens that aren't a folder: Home, Bin, Settings, and the Help dialog.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { availability, fileKind, sizeText, timeText, errorText } from './logic.js'
import { modal, actions, note, doButton, confirmBox, toast } from './ui.js'
import { activityList, swarmCard, canManage } from './people.js'

/** @typedef {import('./api.js').Api} Api */
/** @typedef {import('./api.js').Space} Space */
/** @typedef {import('./api.js').Link} Link */
/**
 * @typedef {object} PagesCtx
 * @property {Api} api
 * @property {() => Space[]} spaces
 * @property {() => Space | null} space
 * @property {(key: string, folder?: string, select?: string) => void} open a space, a folder of it, an entry to select
 * @property {() => void} createSpace
 * @property {() => void} joinSpace
 * @property {() => Promise<void>} reload the spaces list changed
 * @property {(identity: string) => string} nameOf
 * @property {(text: string) => void} say
 * @property {ReturnType<typeof import('./activity.js').createActivity>} activity
 * @property {() => string} guide the long guide's address, or ''
 */

/** What a paused link says. @type {Record<string, string>} */
const PAUSED = {
  missing: 'The folder is gone or not plugged in. Nothing is deleted; it resumes when it is back.',
  'mass-delete': 'A change would remove most of its files. Check the folder, then confirm, or put the files back.',
  removed: 'You were removed from this space. It resumes if you are let back in.',
  'in-bin': 'The space folder is in the bin. Restore it to resume.'
}

/** @param {string} title @param {string} [sub] */
const head = (title, sub) => h('div', { class: 'f-head' }, h('div', { class: 'f-titles' }, h('h1', null, title), sub && h('p', { class: 'sub' }, sub)))

// ---------------------------------------------------------------------------------------------- Home

/** @param {PagesCtx} ctx */
export function createHome (ctx) {
  const el = h('section', { class: 'page home', 'aria-label': 'Home' })
  let token = 0

  async function refresh () {
    const my = ++token
    const spaces = ctx.spaces()
    fill(el, head('Home', `${spaces.length} space${spaces.length === 1 ? '' : 's'}`), h('p', { class: 'hint', role: 'status' }, 'Loading…'))
    try {
      const [links, recent, swarm, stars] = await Promise.all([ctx.api.links(), ctx.api.recent(8), ctx.space() ? ctx.api.swarm(/** @type {Space} */ (ctx.space()).key) : null, ctx.api.starred().catch(() => [])])
      if (my !== token) return
      /** @param {{ space: string, spaceName: string, entry: import('./logic.js').Entry }} r */
      const rrow = (r) => h('button', { type: 'button', class: 'hb-row rrow', role: 'listitem', onclick: () => ctx.open(r.space, r.entry.parent, r.entry.id) },
          h('span', { class: 'name' }, icon(fileKind(r.entry.name), 2), h('span', { class: 'copy' }, h('span', { class: 'title' }, r.entry.name), h('span', { class: 'meta' }, r.spaceName))),
          h('span', { class: 'mod' }, timeText(r.entry.mtime)), h('span', { class: 'av' }, availability(r.entry) === 'unavailable' ? h('span', { class: 'hb-badge unavail' }, icon('warning'), 'Unavailable') : availability(r.entry) === 'device' ? h('span', { class: 'hb-badge' }, icon('device'), 'On this device') : h('span', { class: 'hb-badge' }, 'Online')))
      fill(el, head('Home', `${spaces.length} space${spaces.length === 1 ? '' : 's'}`),
        h('div', { class: 'section-label' }, h('h2', null, 'Spaces'),
          h('span', { class: 'row-actions' }, h('button', { type: 'button', onclick: () => ctx.joinSpace() }, 'Join a space'), h('button', { type: 'button', class: 'primary', onclick: () => ctx.createSpace() }, icon('plus'), h('span', null, 'New space')))),
        spaces.length ? h('div', { class: 'cards' }, ...spaces.map((s) => card(s, links.filter((l) => l.space === s.key)))) : h('div', { class: 'hb-empty' }, icon('folder', 3), h('h3', null, 'No spaces yet'), h('p', null, 'Make a space for your files, or join one with an invite code.')),
        ...(stars.length ? [h('div', { class: 'section-label' }, h('h2', null, 'Starred')), h('div', { class: 'recent', role: 'list' }, ...stars.map(rrow))] : []),
        h('div', { class: 'section-label' }, h('h2', null, 'Recent files')),
        recent.length ? h('div', { class: 'recent', role: 'list' }, ...recent.map(rrow)) : h('p', { class: 'hint' }, 'Files you and others change show up here.'),
        // beside the files on a wide screen the side panel has these two; below it they live here
        h('div', { class: 'home-extra' }, swarmCard(swarm), h('div', { class: 'section-label' }, h('h2', null, 'Recent activity')), activityList(ctx.activity.items, { limit: 8 })))
    } catch (err) { if (my === token) fill(el, head('Home'), h('p', { class: 'hint', role: 'alert' }, errorText(err))) }
  }

  /** @param {Space} s @param {Link[]} links */
  function card (s, links) {
    const paused = links.find((l) => l.paused)
    const state = s.state === 'offline' ? 'Nobody online: its files can\'t be listed now.' : paused ? 'Sync paused: ' + (paused.paused ?? '') : links.some((l) => l.blocked?.length) ? 'Some changes are blocked by a folder rule: see Settings.' : links.length ? 'Synced to ' + links[0].path : 'Browse only: files stay in the swarm.'
    const open = h('button', { type: 'button', class: 'card-open', onclick: () => ctx.open(s.key) },
      h('span', { class: 'hb-avatar' }, s.name.slice(0, 1)), h('span', { class: 'copy' }, h('span', { class: 'title' }, s.name), h('span', { class: 'meta' }, `${s.members} member${s.members === 1 ? '' : 's'} · ${s.online} online`)),
      h('span', { class: 'hb-badge' }, s.role))
    return h('div', { class: 'card' + (s.state === 'offline' ? ' is-off' : '') }, open,
      h('p', { class: 'state ' + (paused || s.state === 'offline' ? 'warn' : '') }, (paused || s.state === 'offline') && icon('warning'), state),
      !links.length && s.state === 'ok' && h('button', { type: 'button', class: 'linkish', onclick: async () => {
        try { await ctx.api.link(s.key, s.key); toast('Syncing ' + s.name + ' to a folder'); refresh() } catch (e) { toast(errorText(e), { error: true }) }
      } }, 'Sync to a folder'))
  }

  ctx.api.on('change', () => { if (el.isConnected && !el.hidden) refresh() })
  return { el, refresh }
}

// ---------------------------------------------------------------------------------------------- Bin

/** @param {PagesCtx} ctx */
export function createBin (ctx) {
  const el = h('section', { class: 'page bin', 'aria-label': 'Bin' })
  let token = 0

  async function refresh () {
    const s = ctx.space()
    const my = ++token
    if (!s) { fill(el, head('Bin'), h('p', { class: 'hint' }, 'Choose a space first.')); return }
    try {
      const [bin, trash] = await Promise.all([s.state === 'offline' ? [] : ctx.api.bin(s.key), ctx.api.trash()])
      if (my !== token) return
      const admin = canManage(s)
      fill(el, head('Bin', 'Two places: what was deleted from the space, and what syncing set aside on this device.'),
        h('div', { class: 'section-label' }, h('h2', null, `Shared bin: ${s.name}`),
          h('button', { type: 'button', disabled: !bin.length || s.role === 'reader', onclick: () => confirmBox({ title: 'Empty the bin?', text: admin ? `Everything in ${s.name}'s bin is deleted for everyone. This can't be undone.` : 'What you removed is deleted for everyone; what others removed stays. This can\'t be undone.', ok: 'Empty bin', run: async () => { const r = await ctx.api.emptyBin(s.key); ctx.say(`Emptied ${s.name}'s bin (${r.removed})`); refresh() } }) }, 'Empty bin')),
        h('p', { class: 'hint' }, 'Deleted from the space for everyone in it. Anyone who can edit may restore an item.'),
        bin.length ? h('div', { role: 'list' }, ...bin.map((b) => h('div', { class: 'hb-row brow', role: 'listitem' },
          h('span', { class: 'name' }, icon(b.kind === 'folder' ? 'folder' : fileKind(b.name), 2), h('span', { class: 'copy' }, h('span', { class: 'title' }, b.name), h('span', { class: 'meta' }, `Removed ${timeText(b.binned)} by ${ctx.nameOf(b.by.identity).replace(/^You$/, 'you') || b.by.name || 'someone'}`))),
          h('span', { class: 'size' }, sizeText(b.size)),
          h('button', { type: 'button', disabled: s.role === 'reader', onclick: async () => { try { await ctx.api.restore(s.key, b.id); ctx.say(`Restored ${b.name}`); toast('Restored ' + b.name); refresh() } catch (e) { toast(errorText(e), { error: true }) } } }, 'Restore')))) : h('div', { class: 'hb-empty' }, h('h3', null, 'The bin is empty'), h('p', null, 'Deleted items wait here until someone empties it.')),
        h('div', { class: 'section-label' }, h('h2', null, 'Trash on this device'),
          h('button', { type: 'button', disabled: !trash.length, onclick: () => confirmBox({ title: 'Empty the trash?', text: `${trash.length} file${trash.length === 1 ? '' : 's'} (${sizeText(trash.reduce((n, t) => n + t.size, 0))}) is deleted from this computer for good. Nothing else deletes your files.`, ok: 'Empty trash', run: async () => { await ctx.api.emptyTrash(); refresh() } }) }, 'Empty trash')),
        h('p', { class: 'hint' }, 'Files a linked folder replaced or removed here. Only this device, only you. Emptying it is the one thing that deletes your files.'),
        trash.length ? h('div', { role: 'list' }, ...trash.map((t) => h('div', { class: 'hb-row brow', role: 'listitem' },
          h('span', { class: 'name' }, icon(fileKind(t.path), 2), h('span', { class: 'copy' }, h('span', { class: 'title' }, t.path), h('span', { class: 'meta' }, `${t.folder} · set aside ${timeText(t.trashed)}`))), h('span', { class: 'size' }, sizeText(t.size))))) : h('div', { class: 'hb-empty' }, h('h3', null, 'The trash is empty'), h('p', null, 'Nothing was set aside on this device.')))
    } catch (err) { if (my === token) fill(el, head('Bin'), h('p', { class: 'hint', role: 'alert' }, errorText(err))) }
  }
  return { el, refresh }
}

// ---------------------------------------------------------------------------------------------- Settings

/** @param {PagesCtx} ctx */
export function createSettings (ctx) {
  const el = h('section', { class: 'page settings', 'aria-label': 'Settings' })
  let token = 0

  async function refresh () {
    const my = ++token
    try {
      const [settings, devices, links, storage, seed] = await Promise.all([ctx.api.settings(), ctx.api.devices(), ctx.api.links(), ctx.api.storage(), ctx.api.seed.status().catch(() => null)])
      if (my !== token) return
      const name = h('input', { type: 'text', value: settings.deviceName, 'aria-label': 'Device name' })
      const err = note()
      const floor = h('select', { 'aria-label': 'Free space to keep' }, ...[...new Set([1, 2, 5, 10, 20, 50, Math.round(settings.minFree / 1e9)])].sort((a, b) => a - b).map((g) => h('option', { value: String(g * 1e9), selected: Math.round(settings.minFree / 1e9) === g }, g + ' GB')))
      floor.addEventListener('change', async () => { try { await ctx.api.setSettings({ minFree: Number(floor.value) }); toast('Saved') } catch (e) { err.textContent = errorText(e) } })
      const holdings = h('input', { type: 'checkbox', checked: settings.showHoldings })
      holdings.addEventListener('change', async () => { try { await ctx.api.setSettings({ showHoldings: holdings.checked }); toast('Saved') } catch (e) { err.textContent = errorText(e) } })
      const space = ctx.space()
      const linked = space ? links.some((l) => l.space === space.key) : true
      const days = space && canManage(space) ? await ctx.api.keepVersions(space.key).catch(() => null) : null
      if (my !== token) return
      fill(el, head('Settings'),
        h('h2', null, 'This device'),
        h('div', { class: 'setting' }, h('label', { class: 'field' }, h('span', null, 'Device name'), name), doButton('Save', async () => { await ctx.api.setSettings({ deviceName: name.value }); toast('Saved'); refresh() }, err, { primary: false }), err),
        h('div', { class: 'setting' }, h('label', { class: 'check' }, holdings, h('span', null, 'Show which of my devices hold a file')),
          h('p', { class: 'hint' }, 'The people in your spaces see which of your devices hold a file, never where on the disk. Off: they can still fetch from you, but your files look Unavailable to them while no other holder is shown.')),
        h('h2', null, 'My devices'),
        h('ul', { class: 'holders devices' }, ...devices.map((d) => h('li', null, h('span', { class: 'dot' + (d.online ? ' on' : '') }), (d.name || 'Device') + (d.current ? ' (this one)' : ''), h('small', null, d.online ? ' online' : ' offline')))),
        h('h2', null, 'Free space'),
        h('div', { class: 'setting' }, h('label', { class: 'field' }, h('span', null, 'Keep this much free on the disk'), floor),
          h('p', { class: 'hint' }, `Downloads into a linked folder stop below this and start again when there is room. ${sizeText(storage.free)} free of ${sizeText(storage.total)}.`)),
        space && days !== null && keepBlock(space, days, err),
        seed && seedBlock(seed, refresh),
        h('h2', null, 'Linked folders'),
        h('p', { class: 'hint' }, 'A space is browse-only until you link it: its files then live in a folder you choose and stay in step both ways. Unlinking removes nothing.'),
        links.length ? h('div', { class: 'links' }, ...links.map((l) => linkCard(l, refresh))) : h('p', { class: 'hint' }, 'No space is synced to a folder.'),
        space && !linked && h('p', null, h('button', { type: 'button', disabled: space.state === 'offline', onclick: async () => { try { await ctx.api.link(space.key, space.key); toast('Syncing ' + space.name); refresh() } catch (e) { toast(errorText(e), { error: true }) } } }, icon('link'), h('span', null, `Sync ${space.name} to a folder`))))
    } catch (err) { if (my === token) fill(el, head('Settings'), h('p', { class: 'hint', role: 'alert' }, errorText(err))) }
  }

  /** How long old versions of the files stay restorable: the devices of owner and admins keep them. @param {Space} space @param {number} days @param {HTMLElement} err */
  function keepBlock (space, days, err) {
    const input = h('input', { type: 'number', min: 0, max: 3650, step: 1, value: String(days), 'aria-label': 'Days to keep old versions' })
    return h('div', { class: 'setting' }, h('h2', null, 'Old versions'),
      h('label', { class: 'field' }, h('span', null, `Keep old versions of ${space.name} for this many days`), input),
      h('p', { class: 'hint' }, 'Only the devices of the owner and admins keep old versions. A restore by anyone else may find nothing while none of those devices is online.'),
      doButton('Save', async () => { await ctx.api.setKeepVersions(space.key, Number(input.value)); toast('Saved') }, err, { primary: false }))
  }

  /** What this device keeps for others (SwarmFS's seed policy), in plain words. */
  /** @param {import('./api.js').SeedStatus} st @param {() => void} again */
  function seedBlock (st, again) {
    const GB = [1, 5, 10, 50, 100, 500]
    /** @param {number | null} now @param {(bytes: number | null) => Promise<unknown>} set @param {string} label */
    const capSelect = (now, set, label) => {
      const sel = h('select', { 'aria-label': label }, h('option', { value: '' }, 'No limit'), ...[...new Set([...GB, ...(now ? [Math.round(now / 1e9)] : [])])].sort((a, b) => a - b).map((g) => h('option', { value: String(g * 1e9), selected: now !== null && Math.round(now / 1e9) === g }, g + ' GB')))
      sel.value = now === null ? '' : String(Math.round(now / 1e9) * 1e9)
      sel.addEventListener('change', async () => { try { await set(sel.value ? Number(sel.value) : null); toast('Saved') } catch (e) { toast(errorText(e), { error: true }); again() } })
      return sel
    }
    /** @type {Record<string, string>} */
    const MODES = { browse: 'Only what I open or keep', rare: 'Also help with files few others have', mirror: 'Keep everything' }
    const u = st.used
    return h('div', { class: 'seeding' },
      h('h2', null, 'Keeping files for others'),
      h('p', { class: 'hint' }, `This device holds ${sizeText(u.total)} for spaces: ${sizeText(u.pinned)} you keep, ${sizeText(u.requested)} you opened, ${sizeText(u.helping)} to help others, ${sizeText(u.cache)} of cache.`),
      h('div', { class: 'setting' }, h('label', { class: 'field' }, h('span', null, 'Most this device keeps for all spaces'), capSelect(st.cap, (b) => ctx.api.seed.setCap(null, b), 'Budget for this device'))),
      ...st.spaces.filter((s) => s.kind === 'files').map((s) => {
        const mode = h('select', { 'aria-label': 'What this device keeps of ' + s.name }, ...Object.entries(MODES).map(([v, t]) => h('option', { value: v, selected: s.mode === v }, t)))
        mode.addEventListener('change', async () => { try { await ctx.api.seed.setMode(s.key, /** @type {import('./api.js').SeedMode} */ (mode.value)); toast('Saved') } catch (e) { toast(errorText(e), { error: true }); again() } })
        return h('div', { class: 'card seed' },
          h('div', { class: 'copy' }, h('span', { class: 'title' }, s.name), h('span', { class: 'meta' }, s.health === null ? 'Health not known yet' : `About ${Math.round(s.health * 100)}% of its files have enough copies`, s.atRiskCount ? ` · ${s.atRiskCount} at risk` : '')),
          h('label', { class: 'field' }, h('span', null, 'Keep'), mode),
          h('label', { class: 'field' }, h('span', null, 'Budget for this space'), capSelect(s.cap, (b) => ctx.api.seed.setCap(s.key, b), 'Budget for ' + s.name)))
      }))
  }

  /** Changes a folder's rule forbids stay on this device: each with the folder whose rule it is. @param {Link} l */
  function blockedList (l) {
    const list = h('ul', { class: 'holders blocked', 'aria-label': 'Blocked changes' }, ...(l.blocked ?? []).map((b) => {
      const li = h('li', null, `${b.path}: only people the rule allows can change files here.`)
      ctx.api.get(l.space, b.folder).then((e) => { li.textContent = `${b.path}: a rule on ${e.name} does not let you change it.` }, () => {})
      return li
    }))
    return list
  }

  /** @param {Link} l @param {() => void} again */
  function linkCard (l, again) {
    const s = ctx.spaces().find((x) => x.key === l.space)
    const rules = h('textarea', { rows: 5, 'aria-label': 'Ignore rules for ' + l.path, spellcheck: false })
    const err = note()
    // a link of one folder of the space says which: "Studio › Photos"
    const folderName = h('span', null)
    if (l.folder !== l.space) ctx.api.get(l.space, l.folder).then((e) => { folderName.textContent = ' › ' + e.name }, () => {})
    const box = h('details', { class: 'rules' }, h('summary', null, 'Ignore rules'), h('p', { class: 'hint' }, 'One pattern per line. # starts a comment, * is within a name, ** any depth, a trailing / only folders. They live in the folder\'s .swarmfsignore file.'), rules, err,
      doButton('Save rules', async () => { await ctx.api.setIgnore(l.path, rules.value); toast('Saved') }, err, { primary: false }))
    box.addEventListener('toggle', async () => { if (box.open && !rules.value) { try { rules.value = await ctx.api.ignore(l.path) } catch (e) { err.textContent = errorText(e) } } })
    return h('div', { class: 'card link' + (l.paused ? ' is-paused' : '') },
      h('div', { class: 'copy' }, h('span', { class: 'title' }, l.path), h('span', { class: 'meta' }, s ? s.name : l.space, folderName)),
      h('p', { class: 'state ' + (l.paused || l.blocked?.length ? 'warn' : '') }, (l.paused || l.blocked?.length) && icon('warning'), l.paused ? PAUSED[l.paused] + (l.count ? ` (${l.count} files)` : '') : l.blocked?.length ? 'Some changes are blocked, not synced.' : 'In step.'),
      l.blocked?.length ? blockedList(l) : null,
      h('div', { class: 'row-actions' },
        l.paused === 'mass-delete' && h('button', { type: 'button', onclick: () => confirmBox({ title: 'Remove these files?', text: `${l.count ?? 'Many'} files are gone from ${l.path}. Confirming removes them from the space too (the bin keeps them in a shared space).`, ok: 'Confirm removal', run: async () => { await ctx.api.confirm(l.path); again() } }) }, 'Confirm removal'),
        h('button', { type: 'button', onclick: () => confirmBox({ title: 'Unlink this folder?', text: `${l.path} stops syncing. No file and no entry is removed.`, ok: 'Unlink', run: async () => { await ctx.api.unlink(l.path); await ctx.reload(); again() } }) }, 'Unlink')),
      box)
  }
  ctx.api.on('seed', () => { if (el.isConnected && !el.hidden) refresh() })
  return { el, refresh }
}

// ---------------------------------------------------------------------------------------------- Help

/** @param {PagesCtx} ctx */
export function helpDialog (ctx) {
  const guide = ctx.guide()
  return modal('How it works', (close) => [
    h('div', { class: 'help' },
      h('h3', null, 'Records and bytes'),
      h('p', null, 'A space holds records: names, folders, who changed what. Everyone in it has all the records, so the whole tree is always listed. The bytes of a file stay on the devices that hold it and move straight between people when someone opens it.'),
      h('h3', null, 'Unavailable'),
      h('p', null, 'A file is Unavailable when no device that holds its bytes is online. You still see it; it comes the moment one of them is back. Nothing is lost.'),
      h('h3', null, 'Bin and trash'),
      h('p', null, 'Deleting in a shared space moves the item to the space\'s bin, for everyone, until someone empties it. The trash is different: it is this device\'s own, where syncing sets aside files it replaced or removed. Emptying the trash is the only thing that deletes your files.'),
      h('h3', null, 'Linked folders'),
      h('p', null, 'A space is browse-only until you sync it to a folder. Then its files are real files in that folder, kept in step both ways. Unlinking stops that and removes nothing. If a change would remove most of a folder, syncing pauses and asks you first.'),
      guide ? h('p', null, h('a', { href: guide }, 'Read the full guide')) : h('p', { class: 'hint' }, 'The full guide comes with the official site.')),
    actions(h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close'))
  ])
}

