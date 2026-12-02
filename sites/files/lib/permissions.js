// Folder permissions, history and revert (spec 041): the rule dialog, the History panel (a drawer like People), the
// revert dialog and its report. The pure parts are in rules.js; the data comes only from the adapter.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { errorText, codeOf, knownRules, matchChats } from './logic.js'
import { ruleSource, ruleDraft, ruleOfDraft, roleChoices, overrideEffect, changeLine, authorsOf, restoreState, revertPoints, revertSummary, reportText } from './rules.js'
import { modal, actions, note, doButton, toast } from './ui.js'
import { canManage } from './people.js'

/** @typedef {import('./api.js').Api} Api */
/** @typedef {import('./api.js').Space} Space */
/** @typedef {import('./api.js').Change} Change */
/** @typedef {{ id: string, name: string }} Folder */

/** The name of a folder by its id; the top is the space. @param {Api} api @param {Space} space @param {string} id */
async function nameOfFolder (api, space, id) {
  if (id === space.key) return space.name
  try { return (await api.get(space.key, id)).name } catch { return 'a folder' }
}

/** Tells the app which folders carry a rule, and by which role, so a refusal can name them. @param {string} id @param {string} name @param {{ minRole?: string | null } | null} rule */
export function learn (id, name, rule) {
  if (rule) knownRules.set(id, { name, minRole: rule.minRole ?? null })
  else knownRules.delete(id)
}

/**
 * The folder permissions dialog. Everyone sees it; owner and admins change it.
 * @param {Api} api @param {Space} space @param {Folder} folder @param {() => void} [after] called when the rule was saved
 */
export function ruleDialog (api, space, folder, after) {
  return modal(`Permissions: ${folder.name}`, (close) => {
    const body = h('div', { class: 'rule' }, h('p', { class: 'hint', role: 'status' }, 'Loading…'))
    const err = note()
    const save = doButton('Save', async () => { await api.setFolderRule(space.key, folder.id, ruleOfDraft(draft)); learn(folder.id, folder.name, ruleOfDraft(draft).minRole ? ruleOfDraft(draft) : null); toast('Saved'); after?.() }, err, { close })
    const clear = doButton('Remove rule', async () => { await api.setFolderRule(space.key, folder.id, {}); learn(folder.id, folder.name, null); toast('Rule removed'); after?.() }, err, { primary: false, close })
    save.disabled = clear.disabled = true
    /** @type {ReturnType<typeof ruleDraft>} */
    let draft = ruleDraft({ rule: null }, false)
    /** @type {import('./api.js').Member[]} */
    let people = []
    let source = ''
    let hasRule = false

    async function load () {
      const [r, members] = await Promise.all([api.folderRule(space.key, folder.id), api.members(space.key, folder.id)])
      people = members
      draft = ruleDraft(r, canManage(space))
      const from = r.effective && r.effective.folder !== folder.id ? await nameOfFolder(api, space, r.effective.folder) : ''
      source = ruleSource(r, folder.id, space.key, () => from)
      hasRule = !!r.rule
      draw()
    }

    function draw () {
      const ro = draft.readOnly
      const choices = roleChoices(people)
      const mode = (/** @type {'inherit' | 'role'} */ m, /** @type {string} */ label) => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'rule-mode', checked: draft.mode === m, disabled: ro, onchange: () => { draft.mode = m; draw() } }), h('span', null, label))
      const role = h('select', { 'aria-label': 'Lowest role that can write here', disabled: ro || draft.mode !== 'role' },
        ...choices.map((c) => h('option', { value: c.value, selected: c.value === draft.minRole }, c.label)))
      role.addEventListener('change', () => { draft.minRole = role.value })
      const rows = draft.overrides.map((o) => {
        const who = people.find((m) => m.identity === o.identity)
        const name = who ? (who.you ? 'You' : who.name) : 'Someone'
        const effect = overrideEffect(o, who && { role: who.role, name })
        const sel = h('select', { 'aria-label': `Can ${name} write here`, disabled: ro },
          h('option', { value: 'yes', selected: o.write }, 'can write'), h('option', { value: 'no', selected: !o.write }, 'cannot write'))
        sel.addEventListener('change', () => { o.write = sel.value === 'yes'; draw() })
        return h('li', { class: 'override' }, h('span', { class: 'copy' }, h('span', { class: 'title' }, name), effect && h('span', { class: 'meta' }, effect)), sel,
          h('button', { type: 'button', class: 'icon-btn', disabled: ro, 'aria-label': 'Remove the exception for ' + name, onclick: () => { draft.overrides = draft.overrides.filter((x) => x !== o); draw() } }, icon('close')))
      })
      fill(body,
        h('p', { class: 'hint' }, source),
        h('fieldset', { class: 'who' }, h('legend', null, 'Who can write here'),
          mode('inherit', 'As the space says'),
          h('div', { class: 'only' }, mode('role', 'Only'), role)),
        h('h3', null, 'Exceptions'),
        rows.length ? h('ul', { class: 'overrides' }, ...rows) : h('p', { class: 'hint' }, 'Nobody has an exception.'),
        !ro && addPerson(),
        h('p', { class: 'hint' }, 'Everyone can still read. Owner and admins always write; a reader stays a reader.'),
        ro && h('p', { class: 'hint' }, 'Only the owner and admins change who writes here.'))
      save.disabled = ro
      clear.disabled = ro || !hasRule
    }

    /** Add a person: type to filter the space's people, arrows and Enter (or a click) add them. */
    function addPerson () {
      const box = h('input', { type: 'text', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list', 'aria-controls': 'rule-people', 'aria-label': 'Add a person', placeholder: 'Add a person…' })
      const list = h('div', { id: 'rule-people', class: 'sendlist', role: 'listbox', hidden: true, 'aria-label': 'People' })
      let on = -1
      /** @type {Array<{ key: string, name: string, identity: string | null }>} */
      let shown = []
      const draw2 = () => {
        const left = people.filter((m) => !m.you && !draft.overrides.some((o) => o.identity === m.identity)).map((m) => ({ key: m.identity, name: m.name, identity: m.identity }))
        shown = box.value.trim() ? matchChats(left, box.value) : left.slice(0, 8)
        on = Math.min(on, shown.length - 1)
        fill(list, ...shown.map((c, i) => h('button', { type: 'button', role: 'option', tabindex: -1, 'aria-selected': String(i === on), class: i === on ? 'is-cursor' : '', onclick: () => pick(c) }, c.name)))
        list.hidden = !shown.length
        box.setAttribute('aria-expanded', String(!list.hidden))
      }
      /** @param {{ key: string }} c */
      const pick = (c) => { draft.overrides.push({ identity: c.key, write: true }); draw() }
      box.addEventListener('input', () => { on = -1; draw2() })
      box.addEventListener('focus', draw2)
      box.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) on = (on + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; draw2() } else if (e.key === 'Enter') { e.preventDefault(); if (shown[on] || shown.length === 1) pick(shown[on] ?? shown[0]) } else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); list.hidden = true }
      })
      return h('div', { class: 'sendto' }, box, list)
    }

    load().catch((e) => { err.textContent = errorText(e) })
    return [body, err, actions(h('button', { type: 'button', onclick: () => close() }, 'Close'), clear, save)]
  })
}

/** Every version of a file or folder, newest first. @typedef {{ id: string, name: string, kind: 'file' | 'folder', parent: string }} Target */

/**
 * The History panel: a drawer beside the files, like People.
 * @param {{ api: Api, space: () => Space | null, nameOf: (identity: string) => string, revert: (folder: Folder) => void, close: () => void }} ctx
 */
export function createHistory (ctx) {
  const { api } = ctx
  const title = h('h2', null, 'History')
  const sub = h('p', { class: 'sub' })
  const closeBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close history', onclick: () => ctx.close() }, icon('close'))
  const revertBtn = h('button', { type: 'button', class: 'wide', hidden: true }, icon('history'), h('span', null, 'Revert folder…'))
  const filter = h('select', { 'aria-label': 'Show changes by' }, h('option', { value: '' }, 'Everyone'))
  const list = h('ul', { class: 'history' })
  const more = h('button', { type: 'button', hidden: true }, 'Show more')
  const status = h('p', { class: 'hint', role: 'status' })
  const el = h('aside', { class: 'hb-side', 'aria-label': 'History', hidden: true },
    h('div', { class: 'side-head' }, h('div', null, title, sub), closeBtn), revertBtn, h('label', { class: 'field' }, h('span', null, 'Person'), filter), status, list, more)
  /** @type {Target | null} */
  let target = null
  /** @type {Change[]} */
  let rows = []
  /** @type {string | null} */
  let next = null
  let may = false
  let token = 0
  /** @type {Map<string, { done: number, size: number }>} */
  const fetching = new Map()

  /** @param {Target} t */
  async function show (t) {
    target = t
    filter.value = ''
    rows = []; next = null
    el.hidden = false
    await load(false)
  }

  /** @param {boolean} append */
  async function load (append) {
    const s = ctx.space()
    if (!s || !target) return
    const my = ++token
    const t = target
    title.textContent = 'History'
    sub.textContent = t.name
    revertBtn.hidden = !(t.kind === 'folder' && canManage(s))
    revertBtn.onclick = () => ctx.revert({ id: t.id, name: t.name })
    status.textContent = 'Loading…'
    try {
      const [page, can] = await Promise.all([api.history(s.key, t.id, { author: filter.value || undefined, limit: 30, after: append ? next ?? undefined : undefined }), api.canWrite(s.key, t.kind === 'file' ? t.parent : t.id)])
      if (my !== token) return
      rows = append ? rows.concat(page.items) : page.items
      next = page.next
      may = can
      if (!append && !filter.value) fill(filter, h('option', { value: '' }, 'Everyone'), ...authorsOf(rows).map((a) => h('option', { value: a.identity }, a.name)))
      status.textContent = rows.length ? '' : 'Nothing has changed yet.'
    } catch (err) {
      if (my !== token) return
      rows = []; next = null
      status.textContent = codeOf(err) === 'NOT_ALLOWED' ? 'This space doesn’t keep a history.' : errorText(err)
      if (codeOf(err) === 'NOT_ALLOWED') filter.hidden = true
    }
    draw()
  }

  function draw () {
    more.hidden = !next
    fill(list, ...rows.map((c, i) => {
      const l = changeLine(c)
      const newest = !rows.slice(0, i).some((x) => x.id === c.id)
      const binned = c.changes.includes('binned') && newest
      const rs = restoreState(c, newest, may)
      const f = fetching.get(c.id)
      const act = binned
        ? h('button', { type: 'button', disabled: !may, title: may ? '' : 'You can’t change files here.', onclick: () => restoreBinned(c) }, 'Restore to its place')
        : c.kind === 'file' && !rs.ok && newest ? null
          : c.kind === 'file' ? h('button', { type: 'button', disabled: !rs.ok || !!f, title: rs.why, 'aria-label': rs.ok ? `Restore version ${c.version} of ${c.name}` : `Restore: ${rs.why}`, onclick: () => restoreVersion(c) }, 'Restore') : null
      return h('li', { class: 'change' + (l.ignored ? ' hb-dim' : '') },
        h('span', { class: 'copy' }, h('span', { class: 'title' }, `${l.what}${target?.kind === 'folder' ? ': ' + c.name : ''}`), h('span', { class: 'meta' }, [l.who, l.when, l.size].filter(Boolean).join(' · ')), l.ignored && h('span', { class: 'meta' }, 'Refused by a rule: it never took effect.')),
        f ? h('span', { class: 'fetch' }, h('progress', { class: 'hb-progress', max: f.size || 1, value: f.done, 'aria-label': 'Fetching this version' }), h('button', { type: 'button', class: 'cancel', 'aria-label': 'Cancel restore', onclick: () => api.cancel(c.id) }, icon('close'))) : act)
    }))
  }

  /** @param {Change} c */
  async function restoreVersion (c) {
    const s = ctx.space()
    if (!s) return
    fetching.set(c.id, { done: 0, size: c.size ?? 0 })
    draw()
    try {
      await api.restore(s.key, c.id, c.version)
      toast(`Restored version ${c.version} of ${c.name}`)
    } catch (err) { if (codeOf(err) !== 'CANCELLED') toast(errorText(err), { error: true }) } finally { fetching.delete(c.id); await load(false) }
  }

  /** @param {Change} c */
  async function restoreBinned (c) {
    const s = ctx.space()
    if (!s) return
    try { await api.restore(s.key, c.id); toast(`Restored ${c.name}`) } catch (err) { toast(errorText(err), { error: true }) }
    await load(false)
  }

  filter.addEventListener('change', () => load(false))
  more.addEventListener('click', () => load(true))
  api.on('progress', (p) => { if (fetching.has(p.id) && !p.phase) { fetching.set(p.id, { done: p.done, size: p.size }); draw() } })
  api.on('change', (e) => { if (!el.hidden && e.space === ctx.space()?.key) load(false) })
  return { el, show, reload: () => (target ? load(false) : Promise.resolve()), hide () { el.hidden = true; target = null; token++ }, get open () { return !el.hidden } }
}

/**
 * "Revert folder…": a point in time, what it will do, a confirm, then the report.
 * @param {Api} api @param {Space} space @param {Folder} folder @param {() => void} [after]
 */
export function revertDialog (api, space, folder, after) {
  return modal(`Revert ${folder.name}`, (close) => {
    const points = revertPoints()
    const pick = h('select', { 'aria-label': 'Go back to' }, ...points.map((p, i) => h('option', { value: String(i) }, p.label)), h('option', { value: 'custom' }, 'Pick a date and time…'))
    const stamp = h('input', { type: 'datetime-local', 'aria-label': 'Date and time', hidden: true })
    const summary = h('p', { role: 'status' })
    const err = note()
    const at = () => (pick.value === 'custom' ? (stamp.value ? new Date(stamp.value).getTime() : NaN) : points[Number(pick.value)].at)
    const draw = () => {
      stamp.hidden = pick.value !== 'custom'
      summary.textContent = Number.isFinite(at()) ? revertSummary(folder.name, at()) : 'Choose a date and time.'
    }
    pick.addEventListener('change', draw)
    stamp.addEventListener('input', draw)
    draw()
    const go = doButton('Revert', async () => {
      if (!Number.isFinite(at())) throw new Error('Choose a date and time.')
      const report = await api.revertFolder(space.key, folder.id, at())
      close()
      after?.()
      reportDialog(report, folder.name)
    }, err)
    return [h('label', { class: 'field' }, h('span', null, 'Go back to'), pick), stamp, summary, err, actions(h('button', { type: 'button', onclick: () => close() }, 'Cancel'), go)]
  })
}

/** What a revert did: restored, could not restore (and why), already as it was; copyable. @param {import('./api.js').RevertReport} r @param {string} name */
export function reportDialog (r, name) {
  return modal(`Reverted ${name}`, (close) => [
    h('p', { role: 'status' }, `${r.restored.length} restored, ${r.failed.length} could not be restored, ${r.skipped} already as they were.`),
    r.note && h('p', { class: 'hint' }, r.note),
    r.restored.length > 0 && h('details', null, h('summary', null, `Restored (${r.restored.length})`), h('ul', { class: 'holders' }, ...r.restored.map((x) => h('li', null, `${x.name} (${x.what.join(', ')})`)))),
    r.failed.length > 0 && h('details', { open: true }, h('summary', null, `Could not restore (${r.failed.length})`), h('ul', { class: 'holders' }, ...r.failed.map((x) => h('li', null, `${x.name}: ${errorText({ code: x.code, message: x.message })}`)))),
    actions(h('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(reportText(r, name)); toast('Copied') } catch { toast('Couldn’t copy', { error: true }) } } }, 'Copy the report'), h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close'))])
}
