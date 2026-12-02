// The People panel, the invite and roles dialogs, the swarm card and the activity list. Dialogs and the panel
// take an optional folder `scope` ({ id, name }) so per-folder permissions need no redesign: it goes to the
// adapter as `folder` and shows in the titles; today the adapter ignores it.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { initials, timeText, errorText, matchChats } from './logic.js'
import { modal, actions, note, doButton, confirmBox, toast } from './ui.js'

/** @typedef {import('./api.js').Api} Api */
/** @typedef {import('./api.js').Space} Space */
/** @typedef {import('./api.js').Member} Member */
/** @typedef {import('./api.js').Role} Role */
/** @typedef {import('./api.js').Chat} Chat */
/** @typedef {{ id: string, name: string } | undefined} Scope */

/** @type {Record<Role, string>} */
export const ROLE_TEXT = {
  owner: 'Everything; made the space.',
  admin: 'Everything but the owner\'s own powers: people, roles, the bin.',
  trusted: 'Adds and changes files; may invite when the space allows.',
  editor: 'Adds and changes files.',
  reader: 'Read only.'
}
const READER_WHY = 'A private space has no readers yet.'

/** @param {Space} s @returns {boolean} */
export const canManage = (s) => s.role === 'owner' || s.role === 'admin'

/** "online", "2 devices · online", "last seen 8 min ago". @param {Member} m */
function detail (m) {
  const dev = `${m.devices} device${m.devices === 1 ? '' : 's'}`
  return m.online ? `${dev} · online` : m.seen ? 'Last seen ' + timeText(m.seen) : dev + ' · offline'
}

/** @param {Member} m */
export function person (m) {
  return h('span', { class: 'person' },
    h('span', { class: 'who' }, h('span', { class: 'hb-avatar' }, initials(m.name)), h('i', { class: 'status' + (m.online ? ' on' : ''), role: 'img', 'aria-label': m.online ? 'online' : 'offline' })),
    h('span', { class: 'copy' }, h('span', { class: 'title' }, m.you ? 'You' : m.name), h('span', { class: 'meta' }, detail(m))),
    h('span', { class: 'hb-badge' }, m.role))
}

/**
 * "Send to": type to filter, arrows and Enter (or a click) send the invite into that conversation as a card.
 * @param {Api} api @param {string} code @param {{ textContent: string | null }} err
 */
function sendTo (api, code, err) {
  const sent = h('p', { class: 'hint', role: 'status' })
  const box = h('input', { type: 'text', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': 'send-list', 'aria-label': 'Send to a contact or group', placeholder: 'Send to a contact or a group…', disabled: true })
  const list = h('div', { id: 'send-list', class: 'sendlist', role: 'listbox', hidden: true, 'aria-label': 'Contacts and groups' })
  /** @type {Chat[]} */
  let shown = []
  let on = -1
  /** @type {Chat[]} */
  let chats = []
  function draw () {
    shown = box.value.trim() ? matchChats(chats, box.value) : chats.slice(0, 8)
    on = Math.min(on, shown.length - 1)
    fill(list, ...shown.map((c, i) => h('button', { type: 'button', role: 'option', id: 'send-' + i, tabindex: -1, 'aria-selected': String(i === on), class: i === on ? 'is-cursor' : '', onclick: () => send(c) }, (c.identity ? '@ ' : '# ') + c.name)))
    list.hidden = !shown.length
    box.setAttribute('aria-expanded', String(!list.hidden))
    if (on >= 0) box.setAttribute('aria-activedescendant', 'send-' + on); else box.removeAttribute('aria-activedescendant')
  }
  /** @param {Chat} c */
  async function send (c) {
    try {
      err.textContent = ''
      await api.sendInvite(c.key, code)
      sent.append(`Sent to ${c.name}. `)
      box.value = ''
      on = -1
      draw()
    } catch (e) { err.textContent = errorText(e) }
  }
  box.addEventListener('input', () => { on = -1; draw() })
  box.addEventListener('focus', draw)
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) on = (on + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; draw() } else if (e.key === 'Enter') { e.preventDefault(); if (shown[on] || shown.length === 1) send(shown[on] ?? shown[0]) } else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); list.hidden = true }
  })
  // asked now, so the person's yes to contacts comes when they use it, not before
  api.chats().then((c) => { chats = c; box.disabled = false }, (e) => { sent.textContent = 'Sending here needs access to your contacts: ' + errorText(e) })
  return h('div', { class: 'sendto' }, h('p', null, 'Or send it as an invitation they can accept or decline:'), box, list, sent)
}

/**
 * @param {Api} api @param {Space} space @param {Scope} [scope]
 * @param {() => void} [after] called when the invite is made, for the panel to refresh
 */
export function inviteDialog (api, space, scope, after) {
  return modal(scope ? `Invite to ${scope.name}` : `Invite to ${space.name}`, (close) => {
    const role = h('select', { 'aria-label': 'Role' }, h('option', { value: 'editor' }, 'Editor'), h('option', { value: 'reader', disabled: true }, 'Reader (' + READER_WHY + ')'))
    const uses = h('select', { 'aria-label': 'Uses' }, ...[[1, 'One person'], [5, 'Up to 5 people'], [25, 'Up to 25 people']].map(([v, l]) => h('option', { value: String(v) }, String(l))))
    const days = h('select', { 'aria-label': 'Expires' }, ...[[1, 'in a day'], [7, 'in a week'], [30, 'in a month'], [0, 'never']].map(([v, l]) => h('option', { value: String(v) }, String(l))))
    const out = h('div', { class: 'made', hidden: true })
    const err = note()
    const make = doButton('Make an invite code', async () => {
      const d = Number(days.value)
      const code = await api.invite(space.key, { role: /** @type {Role} */ (role.value), uses: Number(uses.value), expires: d ? Date.now() + d * 86400000 : 0, folder: scope?.id })
      const field = h('input', { type: 'text', readOnly: true, value: code, 'aria-label': 'Invite code' })
      fill(out, h('p', null, 'Copy the code and send it to the person: they paste it in “Join a space”.'), h('div', { class: 'copyrow' }, field,
        h('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(code); toast('Copied') } catch { field.select() } } }, 'Copy'),
        h('button', { type: 'button', onclick: async () => { try { await api.revokeInvite(space.key, code); out.hidden = true; toast('Invite revoked') } catch (e) { err.textContent = errorText(e) } } }, 'Revoke')), sendTo(api, code, err))
      out.hidden = false
      field.select()
      after?.()
    }, err)
    return [
      h('p', null, scope ? `People you invite get a role in ${scope.name}.` : 'Anyone with the code joins as the role you pick.'),
      h('label', { class: 'field' }, h('span', null, 'Role'), role), h('label', { class: 'field' }, h('span', null, 'Who can use it'), uses), h('label', { class: 'field' }, h('span', null, 'Expires'), days),
      err, out, actions(h('button', { type: 'button', onclick: () => close() }, 'Close'), make)]
  })
}

/** @param {Api} api @param {Space} space @param {Scope} [scope] @param {() => void} [after] */
export function rolesDialog (api, space, scope, after) {
  return modal(scope ? `People in ${scope.name}` : `People in ${space.name}`, (close) => {
    const list = h('div', { class: 'roles' })
    const err = note()
    const mine = canManage(space)
    async function load () {
      const members = await api.members(space.key, scope?.id)
      fill(list, ...members.map((m) => {
        const locked = !mine || m.role === 'owner' || m.you
        const sel = h('select', { 'aria-label': `Role of ${m.name}`, disabled: locked, title: locked ? (mine ? 'The owner\'s role and your own stay' : 'Only the owner and admins change roles') : '' },
          ...(['owner', 'admin', 'trusted', 'editor', 'reader']).map((r) => h('option', { value: r, selected: r === m.role, disabled: r === 'owner' && m.role !== 'owner' || r === 'reader' }, r === 'reader' ? 'reader (' + READER_WHY + ')' : r)))
        sel.addEventListener('change', async () => {
          try { await api.setRole(space.key, m.identity, /** @type {Role} */ (sel.value), scope?.id); err.textContent = ''; after?.() } catch (e) { err.textContent = errorText(e); await load() }
        })
        return h('div', { class: 'role-row' }, person({ ...m, role: m.role }), sel,
          h('button', { type: 'button', disabled: locked, 'aria-label': 'Remove ' + m.name, title: locked ? '' : 'Remove from the space', onclick: async () => {
            await confirmBox({ title: `Remove ${m.name}?`, text: `${m.name} loses access to ${space.name}. Their linked folders pause; files already on their devices stay.`, ok: 'Remove', run: async () => { await api.removeMember(space.key, m.identity, scope?.id); await load(); after?.() } })
          } }, icon('close')))
      }))
    }
    load().catch((e) => { err.textContent = errorText(e) })
    return [h('p', { class: 'hint' }, 'Roles: ' + (['owner', 'admin', 'trusted', 'editor'])
      .map((r) => `${r}: ${ROLE_TEXT[/** @type {Role} */ (r)].toLowerCase()}`).join(' ')), list, err,
    actions(!mine && h('span', { class: 'hint' }, 'Only the owner and admins change roles.'), h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Done'))]
  })
}

/**
 * The swarm card: how healthy this space's reach is.
 * @param {{ devices: number, online: number, available: number } | null} s
 */
export function swarmCard (s) {
  const state = !s ? 'Checking the swarm…' : s.online === 0 ? 'Nobody online' : s.available >= 90 ? 'Healthy swarm' : s.available >= 50 ? 'Partly reachable' : 'Mostly out of reach'
  return h('div', { class: 'swarm', role: 'group', 'aria-label': 'Swarm' },
    icon('swarm', 2), h('div', null, h('h3', null, state), h('p', null, s ? `${s.online} of ${s.devices} devices online · ${s.available}% available` : '')),
    h('span', { class: 'status' + (s && s.online ? ' on' : ''), role: 'img', 'aria-label': s && s.online ? 'online' : 'offline' }))
}

/**
 * @param {import('./activity.js').Note[]} notes
 * @param {{ limit?: number, empty?: string }} [o]
 */
export function activityList (notes, { limit = 5, empty = 'Nothing yet. Changes by you and the people you share with show up here.' } = {}) {
  const shown = notes.slice(0, limit)
  if (!shown.length) return h('p', { class: 'hint' }, empty)
  return h('ul', { class: 'activity' }, ...shown.map((n) => h('li', { class: n.kind }, icon(n.icon), h('span', { class: 'copy' }, h('span', null, n.text), h('small', null, timeText(n.at))))))
}

/**
 * The side panel: people, the swarm card, recent activity.
 * @param {{ api: Api, activity: ReturnType<typeof import('./activity.js').createActivity>, space: () => Space | null, invite: () => void, manage: () => void, all: () => void }} ctx
 */
export function createSide (ctx) {
  const list = h('div', { class: 'people' })
  const plus = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Invite people', title: 'Invite people', onclick: () => ctx.invite() }, icon('plus'))
  const manage = h('button', { type: 'button', class: 'wide', onclick: () => ctx.manage() }, icon('people'), h('span', null, 'Manage members'))
  const card = h('div', { class: 'cardslot' })
  const feed = h('div', { class: 'feed' })
  const el = h('aside', { class: 'hb-side', 'aria-label': 'People' },
    h('div', { class: 'side-head' }, h('div', null, h('h2', null, 'People'), h('p', { class: 'sub' }, 'Who can access this space')), plus),
    list, manage, card,
    h('div', { class: 'section-label' }, h('h3', null, 'Recent activity'), h('button', { type: 'button', class: 'linkish', onclick: () => ctx.all() }, 'View all')), feed)
  let token = 0

  function drawFeed () { fill(feed, activityList(ctx.activity.items)) }
  ctx.activity.subscribe(drawFeed)
  drawFeed()

  async function refresh () {
    const s = ctx.space()
    const my = ++token
    if (!s) { fill(list); return }
    plus.disabled = manage.disabled = false
    const mine = canManage(s)
    plus.title = mine ? 'Invite people' : 'Only the owner and admins invite people'
    plus.disabled = !mine
    fill(card, swarmCard(null))
    try {
      const [members, swarm] = await Promise.all([ctx.api.members(s.key), ctx.api.swarm(s.key)])
      if (my !== token) return
      fill(list, ...members.map((m) => h('div', { class: 'member' }, person(m), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Roles of ' + m.name, title: 'Roles', onclick: () => ctx.manage() }, icon('more')))))
      fill(card, swarmCard(swarm))
    } catch (err) {
      if (my !== token) return
      fill(list, h('p', { class: 'hint', role: 'alert' }, errorText(err)))
      fill(card)
    }
  }
  ctx.api.on('members', () => refresh())
  ctx.api.on('change', () => refresh())

  return { el, refresh }
}
