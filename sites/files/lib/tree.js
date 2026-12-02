// The folder tree of the sidebar: the IDE's fileTree (sites/ide/lib/tree.js), copied (a site loads only its own
// files) and cut to what folders need: no files, no rename, no menu. Keys as WAI-ARIA's tree.

import { icon } from './icon.js'

/** @typedef {{ name: string, path: string, children: TreeNode[] }} TreeNode */

/**
 * The tree of folder paths, by name.
 * @param {string[]} paths
 * @returns {TreeNode[]}
 */
export function nest (paths) {
  /** @typedef {{ name: string, path: string, children: Map<string, Building> }} Building */
  /** @type {Building} */
  const root = { name: '', path: '', children: new Map() }
  for (const p of paths) {
    let node = root
    const parts = p.split('/').filter(Boolean)
    parts.forEach((name, i) => {
      if (!node.children.has(name)) node.children.set(name, { name, path: parts.slice(0, i + 1).join('/'), children: new Map() })
      node = /** @type {Building} */ (node.children.get(name))
    })
  }
  /** @param {Building} n @returns {TreeNode[]} */
  const order = (n) => [...n.children.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    .map((c) => ({ name: c.name, path: c.path, children: order(c) }))
  return order(root)
}

/**
 * @param {HTMLElement} el
 * @param {object} o
 * @param {string} o.label
 * @param {(path: string) => void} o.open a folder chosen
 */
export function folderTree (el, { label, open }) {
  /** @type {TreeNode[]} */
  let nodes = []
  /** @type {string | null} */
  let selected = null
  /** @type {string | null} */
  let focused = null
  /** @type {Set<string>} */
  const expanded = new Set()
  /** @type {Set<string>} folders that carry a rule: a lock after the name */
  let locked = new Set()
  const list = document.createElement('div')
  list.className = 'tree'
  list.setAttribute('role', 'tree')
  list.setAttribute('aria-label', label)
  el.replaceChildren(list)

  /** @param {TreeNode[]} [from] @param {number} [level] @param {Array<TreeNode & { level: number }>} [out] */
  function visible (from = nodes, level = 1, out = []) {
    for (const n of from) {
      out.push({ ...n, level })
      if (expanded.has(n.path)) visible(n.children, level + 1, out)
    }
    return out
  }

  function draw () {
    const rows = visible()
    if (!rows.some((r) => r.path === focused)) focused = rows.find((r) => r.path === selected)?.path ?? rows[0]?.path ?? null
    list.replaceChildren(...rows.map((r) => {
      const row = document.createElement('div')
      row.className = 'tree-row'
      row.setAttribute('role', 'treeitem')
      row.dataset.path = r.path
      row.setAttribute('aria-level', String(r.level))
      row.setAttribute('aria-selected', String(r.path === selected))
      row.setAttribute('aria-expanded', String(expanded.has(r.path)))
      row.tabIndex = r.path === focused ? 0 : -1
      row.style.paddingLeft = 4 + (r.level - 1) * 14 + 'px'
      const twisty = document.createElement('span')
      twisty.className = 'tree-twisty'
      twisty.setAttribute('aria-hidden', 'true')
      twisty.textContent = expanded.has(r.path) ? '▾' : '▸'
      const name = document.createElement('span')
      name.className = 'tree-name'
      name.textContent = r.name
      row.title = r.path
      row.append(twisty, icon('folder'), name)
      if (locked.has(r.path)) { const l = icon('lock'); l.setAttribute('role', 'img'); l.setAttribute('aria-label', 'has its own rule for who writes'); l.title = 'Has its own rule for who writes'; row.append(l) }
      row.addEventListener('click', () => choose(r.path))
      row.addEventListener('keydown', key)
      return row
    }))
    if (!rows.length) list.append(Object.assign(document.createElement('div'), { className: 'tree-none', textContent: 'No folders yet.' }))
  }

  const focusNow = () => /** @type {HTMLElement | null} */ (list.querySelector('[tabindex="0"]'))?.focus()

  /** @param {string} path */
  function choose (path) {
    selected = path
    focused = path
    if (expanded.has(path)) expanded.delete(path)
    else expanded.add(path)
    draw()
    focusNow()
    open(path)
  }

  /** @param {KeyboardEvent} e */
  function key (e) {
    const rows = visible()
    const i = rows.findIndex((r) => r.path === /** @type {HTMLElement} */ (e.currentTarget).dataset.path)
    const r = rows[i]
    /** @param {number} j */
    const go = (j) => { if (rows[j]) { focused = rows[j].path; draw(); focusNow() } }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(rows.length - 1)
    else if (e.key === 'ArrowRight') { if (!expanded.has(r.path)) { expanded.add(r.path); go(i); open(r.path) } else go(i + 1) }
    else if (e.key === 'ArrowLeft') {
      if (expanded.has(r.path)) { expanded.delete(r.path); go(i) } else if (r.path.includes('/')) go(rows.findIndex((x) => x.path === r.path.slice(0, r.path.lastIndexOf('/'))))
    } else if (e.key === 'Enter' || e.key === ' ') choose(r.path)
    else return
    e.preventDefault()
  }

  return {
    /** @param {string[]} paths the folders known so far @param {Set<string>} [rules] those among them with a rule */
    set (paths, rules = new Set()) { nodes = nest(paths); locked = rules; draw() },
    /** Highlight a folder and open the ones above it. @param {string | null} path */
    select (path) {
      selected = path
      focused = path ?? focused
      const parts = path ? path.split('/') : []
      for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join('/'))
      draw()
    }
  }
}
