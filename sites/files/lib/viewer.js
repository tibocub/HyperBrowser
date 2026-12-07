// The viewer: a file shown, played or edited in the app, over the list (spec 042). Images, audio and video, by the file's own
// extension; the bytes come from `api.view`, an address of this site that the shell answers from the held (or just
// fetched) file with byte ranges. Text opens in the editor (read-only text for who can't write): it saves by itself after
// a pause, as the next version of the file, and when someone else edited meanwhile it asks which version to keep. Left and
// right go through the other viewable files of the folder; Escape closes (after saving).

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { viewKind, sizeText, errorText, codeOf } from './logic.js'
import { startCollab } from './collab.js'

/** @typedef {import('./logic.js').Entry} Entry */
/** @typedef {import('./api.js').Api} Api */
/** @typedef {{ id: string, hash: string | null, dirty: boolean, conflict: boolean, saving: Promise<void> | null, timer: number, delay: number, banner: HTMLElement, bytes: () => Promise<Uint8Array>, reload: () => Promise<void>, saved?: () => void, follower?: () => boolean, text?: string, clean?: () => void, destroy: () => void }} Doc what is being edited, a text or a PDF: `hash` the version it started from (none: overwrite), `bytes` what to save, `reload` the other version in place of it, `follower`: another editor of the file writes it (co-editing: one of them does) */

// cursor colours that read on a light and a dark page
const CURSORS = ['#d9480f', '#1c7ed6', '#2f9e44', '#ae3ec9', '#c2255c', '#0c8599', '#e67700', '#5f3dc4']

/**
 * @param {object} o
 * @param {Api} o.api
 * @param {string} o.space the space's key
 * @param {Entry[]} o.entries the folder's, in the order shown: the viewable ones are the pictures to go through
 * @param {string} o.id the one to show first
 * @param {(e: Entry) => void} o.openWith the system's own app, for what the viewer can't show
 * @returns {HTMLDialogElement}
 */
export function openViewer ({ api, space, entries, id, openWith }) {
  const list = entries.filter((e) => e.kind === 'file' && viewKind(e.name))
  let at = Math.max(0, list.findIndex((e) => e.id === id))
  let token = 0 // a slow load never lands on a file that is no longer the one shown
  const back = /** @type {HTMLElement | null} */ (document.activeElement)
  /** @type {Doc | null} */
  let doc = null // the text being edited

  const title = h('h2', { id: 'viewer-title' })
  const where = h('span', { class: 'hint' })
  const status = h('span', { class: 'hint', role: 'status', 'aria-live': 'polite' })
  const stage = h('div', { class: 'stage', role: 'region', 'aria-live': 'polite' })
  const prev = h('button', { type: 'button', 'aria-label': 'Previous', title: 'Previous (left arrow)', onclick: () => go(-1) }, icon('back'))
  const next = h('button', { type: 'button', 'aria-label': 'Next', title: 'Next (right arrow)', onclick: () => go(1) }, icon('forward'))
  const system = h('button', { type: 'button', onclick: () => openWith(list[at]) }, 'Open with the system app')
  const close = h('button', { type: 'button', class: 'primary', onclick: () => leave() }, 'Close')
  const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'hb-viewer', 'aria-labelledby': 'viewer-title' },
    h('header', null, h('div', { class: 'name' }, title, where, status), h('div', { class: 'row-actions' }, prev, next, system, close)), stage))

  /** @param {number} by */
  async function go (by) {
    if (list.length < 2 || !await flush()) return
    at = (at + by + list.length) % list.length
    show()
  }

  /** Saves what is unsaved; false when it could not be (a conflict to settle, an error shown): leaving would lose it. @returns {Promise<boolean>} */
  async function flush () {
    if (!doc) return true
    await save(doc)
    return !doc.dirty && !doc.conflict
  }

  async function leave () {
    if (await flush()) dlg.close()
  }

  /** @param {string} text */
  const say = (text) => fill(status, text)

  /** @param {Doc} d */
  async function save (d) {
    clearTimeout(d.timer)
    if (d.saving) return d.saving
    if (d.follower?.()) { d.dirty = false; say('Editing together'); return } // what is typed reaches the editor who writes the file
    if (!d.dirty || d.conflict) return
    d.saving = (async () => {
      while (d.dirty && !d.conflict) {
        d.dirty = false
        say('Saving…')
        try {
          d.hash = (await api.write(space, d.id, await d.bytes(), d.hash)).hash
          d.saved?.()
          d.clean?.()
          if (!d.dirty) say('Saved')
        } catch (err) {
          d.dirty = true
          if (codeOf(err) === 'CONFLICT') conflict(d)
          else say('Not saved: ' + errorText(err))
          return
        }
      }
    })().finally(() => { d.saving = null })
    return d.saving
  }

  /** Someone else saved a version meanwhile: nothing is written until the person picks. @param {Doc} d */
  function conflict (d) {
    d.conflict = true
    say('Not saved: someone else edited this file')
    fill(d.banner,
      h('span', null, 'Someone else edited this file while you were editing it. '),
      h('button', { type: 'button', onclick: () => reload(d) }, 'Use their version'),
      h('button', { type: 'button', onclick: () => { d.hash = null; d.conflict = false; d.dirty = true; save(d) } }, 'Keep mine'))
    d.banner.hidden = false
  }

  /** Their version replaces what is in the editor. @param {Doc} d */
  async function reload (d) {
    try {
      await d.reload()
      d.dirty = d.conflict = false
      d.banner.hidden = true
      say('Showing their version')
    } catch (err) { say('Could not read it: ' + errorText(err)) }
  }

  /** @param {Entry} e @param {number} my */
  async function showText (e, my) {
    const [v, writable] = await Promise.all([api.read(space, e.id), api.canWrite(space, e.parent).catch(() => false)])
    if (my !== token) return
    const text = new TextDecoder().decode(v.bytes)
    stage.classList.add('text')
    if (!writable) { fill(stage, h('pre', { class: 'plain', tabindex: 0, 'aria-label': e.name }, text)); say('Read only'); return }
    const lib = await import('../vendor/editor.js')
    if (my !== token) return
    const host = h('div', { class: 'editor' })
    const banner = h('div', { class: 'banner', role: 'alert', hidden: true })
    const presence = h('div', { class: 'presence', role: 'status', 'aria-live': 'polite', hidden: true })
    fill(stage, banner, presence, host)
    const people = await api.members(space).catch(() => [])
    const you = people.find((m) => m.you)
    const user = colourOf(you?.identity ?? e.id, you?.name || 'You')
    /** @type {Awaited<ReturnType<typeof startCollab>> | null} */
    let collab = null
    /** @type {Doc | null} */
    let d = null // what the room's first events may reach before the editor is made
    /** @type {import('../vendor/editor.js').Editor | null} */
    let ed = null
    try {
      collab = await startCollab({
        api, space, entry: e.id, text, lib, user,
        onPeers: () => showPeople(), onLeader: () => { if (collab?.leader() && d && ed && ed.get() !== d.text) changed(d) },
        onSaved: (hash) => { if (d) d.hash = hash }
      })
      await collab.ready
    } catch { collab?.destroy(); collab = null } // no room (an old engine, an anonymous identity): edited alone, as before
    if (my !== token) { collab?.destroy(); return }
    /** @param {string} identity */
    const nameOf = (identity) => people.find((m) => m.identity === identity)?.name || 'Someone'
    /** Who is editing now: how many, and who, so that no one is surprised by a cursor or a change. */
    function showPeople () {
      if (!collab) return
      const others = collab.peers()
      presence.hidden = others.length === 0
      if (!others.length) return
      const colourFor = (/** @type {string} */ device) => { for (const c of collab?.clientsOf(device) ?? []) { const u = collab?.awareness.getStates().get(c)?.user; if (u) return u.color } return '#888' }
      fill(presence,
        h('strong', null, others.length + 1 + ' people editing now'),
        h('span', { class: 'who' }, h('span', { class: 'dot', style: 'background:' + user.color }), ' You'),
        ...others.map((p) => h('span', { class: 'who' }, h('span', { class: 'dot', style: 'background:' + colourFor(p.device) }), ' ' + (p.identity ? nameOf(p.identity) : 'Someone'))))
      say(collab.leader() ? 'Editing together · you save' : 'Editing together')
    }
    /** @type {Doc} */
    const mine = {
      id: e.id, hash: v.hash, dirty: false, conflict: false, saving: null, timer: 0, delay: 1500, banner, text,
      bytes: async () => new TextEncoder().encode(ed?.get()),
      reload: async () => { const w = await api.read(space, e.id); ed?.set(new TextDecoder().decode(w.bytes)); mine.hash = w.hash; mine.text = ed?.get() },
      follower: () => !!collab && !collab.leader() && collab.peers().length > 0,
      saved: () => collab?.saved(mine.hash ?? ''),
      clean: () => { mine.text = ed?.get() },
      destroy: () => { ed?.destroy(); collab?.destroy() }
    }
    d = mine
    ed = lib.editor(host, {
      name: e.name, doc: collab ? collab.ytext.toString() : text, label: 'Editing ' + e.name, wrap: true,
      history: !collab, extensions: collab ? [lib.yCollab(collab.ytext, collab.awareness, { undoManager: new lib.Y.UndoManager(collab.ytext) }), lib.undoKeys] : [],
      onChange: () => changed(mine)
    })
    doc = mine
    showPeople()
    if (collab && collab.peers().length) say('Editing together')
    ed.focus()
  }

  /** The cursor colour of a person, from who they are: the same on every device. @param {string} who @param {string} name */
  function colourOf (who, name) {
    let n = 0
    for (let i = 0; i < who.length; i++) n = (n * 31 + who.charCodeAt(i)) >>> 0
    const c = CURSORS[n % CURSORS.length]
    return { name, color: c, colorLight: c + '33' }
  }

  /** @param {Doc} d something was edited: saved after a pause */
  function changed (d) { d.dirty = true; say('Unsaved'); clearTimeout(d.timer); d.timer = window.setTimeout(() => save(d), d.delay) }

  /** A PDF: drawn by PDF.js from the address of the file, edited (annotations, forms) by who can write it. @param {Entry} e @param {number} my */
  async function showPdf (e, my) {
    const [v, writable] = await Promise.all([api.view(space, e.id), api.canWrite(space, e.parent).catch(() => false)])
    if (my !== token) return
    const { showPdf: open } = await import('./pdf.js')
    stage.classList.add('text')
    /** @type {Doc | null} */
    let d = null
    const p = await open({ stage, url: v.url, editable: writable, changed: () => { if (d) changed(d) }, say })
    if (my !== token) { p.destroy(); return }
    const banner = h('div', { class: 'banner', role: 'alert', hidden: true })
    stage.prepend(banner)
    d = {
      id: e.id, hash: e.hash ?? null, dirty: false, conflict: false, saving: null, timer: 0, delay: 4000, banner,
      bytes: p.bytes, saved: p.saved, destroy: p.destroy,
      reload: async () => { Object.assign(list[at], await api.get(space, e.id)); window.setTimeout(show) } // the file again, as the other version has it
    }
    doc = d
  }

  function dropText () {
    if (!doc) return
    clearTimeout(doc.timer)
    doc.destroy()
    doc = null
  }

  async function show () {
    const e = list[at]
    const my = ++token
    stopPlaying()
    dropText()
    stage.classList.remove('text')
    say('')
    fill(title, e.name)
    fill(where, `${at + 1} of ${list.length}${e.size != null ? ' · ' + sizeText(e.size) : ''}`)
    prev.disabled = next.disabled = list.length < 2
    fill(stage, h('p', { class: 'hint', role: 'status' }, e.holders.some((x) => x.path) ? 'Loading…' : 'Fetching from the other devices…'), h('button', { type: 'button', onclick: () => api.cancel(e.id) }, 'Cancel'))
    try {
      const kind = viewKind(e.name)
      if (kind === 'text') return await showText(e, my)
      if (kind === 'pdf') return await showPdf(e, my)
      const v = await api.view(space, e.id)
      if (my !== token) return
      const media = kind === 'image'
        ? h('img', { src: v.url, alt: e.name, onerror: () => failed(my, 'This picture could not be read.') })
        : h(kind === 'audio' ? 'audio' : 'video', { src: v.url, controls: true, autoplay: false, preload: 'metadata', onerror: () => failed(my, 'This file could not be played here: the type may need another app.') })
      fill(stage, media)
      if (kind !== 'image') media.focus()
    } catch (err) {
      if (my !== token) return
      failed(my, codeOf(err) === 'CANCELLED' ? 'Cancelled.' : codeOf(err) === 'TOO_LARGE' ? 'This file is too large to edit here (over 5 MiB): open it with another app.' : errorText(err))
    }
  }

  /** @param {number} my @param {string} text */
  function failed (my, text) {
    if (my !== token) return
    fill(stage, h('p', { class: 'hint', role: 'alert' }, text), h('button', { type: 'button', onclick: () => openWith(list[at]) }, 'Open with the system app'))
  }

  function stopPlaying () {
    for (const m of stage.querySelectorAll('audio, video')) { /** @type {HTMLMediaElement} */ (m).pause(); m.removeAttribute('src'); /** @type {HTMLMediaElement} */ (m).load() }
  }

  dlg.addEventListener('keydown', (ev) => {
    if (ev.key === 's' && (ev.ctrlKey || ev.metaKey) && doc) { ev.preventDefault(); save(doc); return }
    const inMedia = doc != null || ev.target instanceof HTMLMediaElement // the player's own arrows seek, the editor's move the caret
    if (ev.key === 'ArrowRight' && !inMedia) { ev.preventDefault(); go(1) }
    if (ev.key === 'ArrowLeft' && !inMedia) { ev.preventDefault(); go(-1) }
  })
  dlg.addEventListener('close', () => { token++; stopPlaying(); dropText(); dlg.remove(); back?.focus?.() })
  dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); leave() }) // Escape: after saving
  dlg.addEventListener('mousedown', (ev) => { if (ev.target === dlg) leave() })
  document.body.append(dlg)
  dlg.showModal()
  show()
  return dlg
}
