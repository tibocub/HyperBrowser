// Keyboard for the theme's .hb-menu (docs/site-api.md "The look"). A site loads only its own files: copy this
// file into your app. The theme is CSS, so the behaviour is here.

/** The Menu key, Shift+F10 and a right click all ask `open` for a context menu, at the pointer or under `el`'s
 * focused row.
 * @param {HTMLElement} el
 * @param {(x: number, y: number, target: HTMLElement) => void} open
 * @returns {() => void} stop */
export function onContextMenu (el, open) {
  /** @param {MouseEvent} e */
  const mouse = (e) => {
    e.preventDefault()
    // from the keyboard Chromium sends contextmenu too, with no pointer: the keydown handler below placed it
    if (e.detail === 0 && e.clientX === 0 && e.clientY === 0) return
    open(e.clientX, e.clientY, /** @type {HTMLElement} */ (e.target))
  }
  /** @param {KeyboardEvent} e */
  const key = (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
    e.preventDefault()
    const at = /** @type {HTMLElement} */ (e.target).getBoundingClientRect()
    open(at.left + 8, at.bottom, /** @type {HTMLElement} */ (e.target))
  }
  el.addEventListener('contextmenu', mouse)
  el.addEventListener('keydown', key)
  return () => { el.removeEventListener('contextmenu', mouse); el.removeEventListener('keydown', key) }
}

/** Arrows (wrapping), Home, End move between the menu's enabled buttons; Escape and Tab call `close`, which should
 * return focus to where the menu was opened from. Focuses the first item. Remove the menu to stop.
 * @param {HTMLElement} menu
 * @param {() => void} close */
export function menuKeys (menu, close) {
  const items = () => /** @type {HTMLElement[]} */ ([...menu.querySelectorAll('button:not(:disabled)')])
  menu.setAttribute('role', 'menu')
  for (const b of menu.querySelectorAll('button')) b.setAttribute('role', 'menuitem')
  menu.addEventListener('keydown', (e) => {
    const all = items()
    const at = all.indexOf(/** @type {HTMLElement} */ (document.activeElement))
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key]
    if (go !== undefined) { e.preventDefault(); all[(go + all.length) % all.length]?.focus() }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close() }
  })
  items()[0]?.focus()
}
