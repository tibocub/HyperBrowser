// Dialogs, menus and toasts on the theme's components (.hb-dialog, .hb-sheet, .hb-menu). On a phone (< 700px) a
// dialog is a bottom sheet and a menu is a sheet of big buttons; a keyboard reaches everything, Escape closes,
// and the focus goes back to where the dialog or menu was opened.

import { h, append } from './dom.js'
import { onContextMenu, menuKeys } from './menu.js'
import { errorText } from './logic.js'

export { onContextMenu }

/** @typedef {import('./dom.js').Kid} Kid */

// A phone, held either way; the drawer and bottom nav follow the width alone. Keep in step with app.css.
export const narrow = () => matchMedia('(width < 700px), (height < 500px)').matches

let ids = 0

/**
 * A modal dialog. `build` returns its content; `close(value)` ends it and settles the promise.
 * @template T
 * @param {string} title
 * @param {(close: (v?: T) => void, dlg: HTMLDialogElement) => Kid[]} build
 * @returns {Promise<T | undefined>}
 */
export function modal (title, build) {
  return new Promise((resolve) => {
    const back = /** @type {HTMLElement | null} */ (document.activeElement)
    const id = 'dlg-' + ++ids
    const dlg = h('dialog', { class: narrow() ? 'hb-sheet' : 'hb-dialog', 'aria-labelledby': id })
    /** @type {T | undefined} */
    let result
    dlg.append(h('h2', { id }, title))
    append(dlg, build((v) => { result = v; dlg.close() }, dlg))
    dlg.addEventListener('close', () => { dlg.remove(); back?.focus?.(); resolve(result) })
    // a click on the backdrop is a click on the dialog itself
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) dlg.close() })
    document.body.append(dlg)
    dlg.showModal()
    // the first field, else the main button
    const first = /** @type {HTMLElement | null} */ (dlg.querySelector('input:not([type=checkbox]), textarea, select, button.primary'))
    first?.focus()
  })
}

/** The buttons row of a dialog. @param {...Kid} kids */
export const actions = (...kids) => h('div', { class: 'actions' }, ...kids)

/** A message line that screen readers hear. */
export const note = () => h('p', { class: 'note', role: 'alert' })

/**
 * A button that runs an async step: disabled while it runs, a failure shows in `where` and the dialog stays.
 * @param {string} label @param {() => Promise<unknown>} run @param {HTMLElement} where @param {{ primary?: boolean, close?: () => void }} [o]
 */
export function doButton (label, run, where, { primary = true, close } = {}) {
  const b = h('button', { class: primary ? 'primary' : '', type: 'button' }, label)
  b.addEventListener('click', async () => {
    b.disabled = true
    where.textContent = ''
    try { await run(); close?.() } catch (err) { where.textContent = errorText(err); b.disabled = false }
  })
  return b
}

/**
 * One text field and OK. `run` may throw: the message shows and the dialog stays.
 * @param {{ title: string, label: string, value?: string, ok?: string, hint?: string, select?: boolean, run: (value: string) => Promise<unknown> }} o
 * @returns {Promise<boolean | undefined>}
 */
export function ask ({ title, label, value = '', ok = 'OK', hint, select = false, run }) {
  return modal(title, (close) => {
    const input = h('input', { type: 'text', value, autocomplete: 'off', spellcheck: false })
    const err = note()
    const go = doButton(ok, () => run(input.value), err, { close: () => close(true) })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click() } })
    if (select) queueMicrotask(() => input.setSelectionRange(0, input.value.lastIndexOf('.') > 0 ? input.value.lastIndexOf('.') : input.value.length))
    return [h('label', { class: 'field' }, h('span', null, label), input), hint && h('p', { class: 'hint' }, hint), err,
      actions(h('button', { type: 'button', onclick: () => close() }, 'Cancel'), go)]
  })
}

/**
 * @param {{ title: string, text: Kid, ok: string, run: () => Promise<unknown> }} o
 * @returns {Promise<boolean | undefined>}
 */
export function confirmBox ({ title, text, ok, run }) {
  return modal(title, (close) => {
    const err = note()
    return [h('p', null, text), err, actions(h('button', { type: 'button', onclick: () => close() }, 'Cancel'), doButton(ok, run, err, { close: () => close(true) }))]
  })
}

/**
 * @typedef {{ label: string, run: () => void, disabled?: boolean, why?: string, icon?: string } | null} Item null: a separator
 */

/**
 * A menu at a point, or on a phone a sheet. Returns when it is closed.
 * @param {Item[]} items @param {{ x?: number, y?: number, label?: string, back?: HTMLElement | null, width?: number }} [o] `width`: as wide as the button it drops from
 */
export function popMenu (items, { x = 0, y = 0, label = 'Actions', back = /** @type {HTMLElement | null} */ (document.activeElement), width = 0 } = {}) {
  const items2 = items.filter((it, i) => it || (i > 0 && items[i - 1] && i < items.length - 1)) // no stray separators
  const row = (/** @type {NonNullable<Item>} */ it, /** @type {() => void} */ close) => h('button', {
    type: 'button', disabled: !!it.disabled, title: it.why, 'aria-label': it.why ? it.label + ': ' + it.why : it.label,
    onclick: () => { close(); it.run() }
  }, it.label, it.disabled && it.why && h('small', null, ' ' + it.why))
  if (narrow()) {
    const dlg = h('dialog', { class: 'hb-sheet', 'aria-label': label })
    const close = () => dlg.close()
    dlg.append(h('div', { class: 'sheet-menu' }, ...items2.map((it) => (it ? row(it, close) : h('hr')))))
    dlg.addEventListener('close', () => { dlg.remove(); back?.focus?.() })
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) dlg.close() })
    document.body.append(dlg)
    dlg.showModal()
    return
  }
  const menu = h('div', { class: 'hb-menu' + (width ? ' is-fit' : ''), 'aria-label': label, style: 'position:fixed; left:0; top:0; visibility:hidden' + (width ? `; width:${width}px; max-width:${width}px` : '') })
  const close = (refocus = true) => {
    menu.remove()
    document.removeEventListener('mousedown', outside, true)
    window.removeEventListener('blur', onBlur)
    if (refocus) back?.focus?.()
  }
  /** @param {MouseEvent} e */
  const outside = (e) => { if (!menu.contains(/** @type {Node | null} */ (e.target))) close(false) }
  const onBlur = () => close(false)
  menu.append(...items2.map((it) => (it ? row(it, () => close(false)) : h('hr'))))
  document.body.append(menu)
  menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + 'px'
  menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + 'px'
  menu.style.visibility = ''
  document.addEventListener('mousedown', outside, true)
  window.addEventListener('blur', onBlur)
  menuKeys(menu, () => close())
}

/** @param {HTMLElement} btn @param {Item[]} items a menu under a button */
export function menuUnder (btn, items, label = 'Actions') {
  const r = btn.getBoundingClientRect()
  popMenu(items, { x: r.left, y: r.bottom + 2, label, back: btn })
}

/** @type {HTMLElement | undefined} */
let toasts
/** A message that goes by itself; a screen reader hears it. @param {string} text @param {{ error?: boolean }} [o] */
export function toast (text, { error = false } = {}) {
  if (!toasts) {
    toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' })
    document.body.append(toasts)
  }
  const t = h('div', { class: 'toast' + (error ? ' is-error' : '') }, text)
  toasts.append(t)
  setTimeout(() => t.remove(), error ? 7000 : 3500)
}
