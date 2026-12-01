// A tiny element builder: h('button', { class: 'x', onclick }, 'text', child). No framework, no template language.

/** @typedef {string | number | boolean | null | undefined | ((e: any) => void)} Prop an `on…` prop is a listener */
/** @typedef {Node | string | number | null | undefined | false} Kid */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, Prop> | null} [props] `class`, `on<event>`, `data-*`/`aria-*` (attributes), the rest are properties
 * @param {Kid[]} kids
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h (tag, props, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue
    if (typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = String(v)
    else if (k === 'style') el.style.cssText = String(v)
    else if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role' || k === 'for' || k === 'title' || k === 'name') el.setAttribute(k, v === true ? '' : String(v))
    else /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (el))[k] = v // any property (value, disabled, hidden...): the DOM's own types are per element
  }
  append(el, kids)
  return el
}

/** @param {Element} el @param {Kid[]} kids */
export function append (el, kids) {
  for (const k of kids) if (k != null && k !== false) el.append(typeof k === 'number' ? String(k) : k)
}

/** @param {Element} el @param {...Kid} kids */
export function fill (el, ...kids) {
  el.replaceChildren()
  append(el, kids)
}
