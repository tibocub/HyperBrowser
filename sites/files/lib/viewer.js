// The viewer: a file shown or played in the app, over the list (spec 042). Images, audio and video, by the file's own
// extension; the bytes come from `api.view`, an address of this site that the shell answers from the held (or just
// fetched) file with byte ranges. Left and right go through the other viewable files of the folder; Escape closes.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { viewKind, sizeText, errorText, codeOf } from './logic.js'

/** @typedef {import('./logic.js').Entry} Entry */
/** @typedef {import('./api.js').Api} Api */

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

  const title = h('h2', { id: 'viewer-title' })
  const where = h('span', { class: 'hint' })
  const stage = h('div', { class: 'stage', role: 'region', 'aria-live': 'polite' })
  const prev = h('button', { type: 'button', 'aria-label': 'Previous', title: 'Previous (left arrow)', onclick: () => go(-1) }, icon('back'))
  const next = h('button', { type: 'button', 'aria-label': 'Next', title: 'Next (right arrow)', onclick: () => go(1) }, icon('forward'))
  const system = h('button', { type: 'button', onclick: () => openWith(list[at]) }, 'Open with the system app')
  const close = h('button', { type: 'button', class: 'primary', onclick: () => dlg.close() }, 'Close')
  const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'hb-viewer', 'aria-labelledby': 'viewer-title' },
    h('header', null, h('div', { class: 'name' }, title, where), h('div', { class: 'row-actions' }, prev, next, system, close)), stage))

  /** @param {number} by */
  function go (by) {
    if (list.length < 2) return
    at = (at + by + list.length) % list.length
    show()
  }

  async function show () {
    const e = list[at]
    const my = ++token
    stopPlaying()
    fill(title, e.name)
    fill(where, `${at + 1} of ${list.length}${e.size != null ? ' · ' + sizeText(e.size) : ''}`)
    prev.disabled = next.disabled = list.length < 2
    fill(stage, h('p', { class: 'hint', role: 'status' }, e.holders.some((x) => x.path) ? 'Loading…' : 'Fetching from the other devices…'), h('button', { type: 'button', onclick: () => api.cancel(e.id) }, 'Cancel'))
    try {
      const v = await api.view(space, e.id)
      if (my !== token) return
      const kind = viewKind(e.name)
      const media = kind === 'image'
        ? h('img', { src: v.url, alt: e.name, onerror: () => failed(my, 'This picture could not be read.') })
        : h(kind === 'audio' ? 'audio' : 'video', { src: v.url, controls: true, autoplay: false, preload: 'metadata', onerror: () => failed(my, 'This file could not be played here: the type may need another app.') })
      fill(stage, media)
      if (kind !== 'image') media.focus()
    } catch (err) {
      if (my !== token) return
      failed(my, codeOf(err) === 'CANCELLED' ? 'Cancelled.' : codeOf(err) === 'NOT_SUPPORTED' ? errorText(err) : errorText(err))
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
    const inMedia = ev.target instanceof HTMLMediaElement // the player's own arrows seek
    if (ev.key === 'ArrowRight' && !inMedia) { ev.preventDefault(); go(1) }
    if (ev.key === 'ArrowLeft' && !inMedia) { ev.preventDefault(); go(-1) }
  })
  dlg.addEventListener('close', () => { token++; stopPlaying(); dlg.remove(); back?.focus?.() })
  dlg.addEventListener('mousedown', (ev) => { if (ev.target === dlg) dlg.close() })
  document.body.append(dlg)
  dlg.showModal()
  show()
  return dlg
}
