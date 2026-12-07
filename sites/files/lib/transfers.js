// What moves: the imports under way (the copy, the hashing, the announce) and the swarm's bandwidth, from the
// 'progress' and 'bandwidth' events. In memory only.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { sizeText } from './logic.js'
import { modal, actions } from './ui.js'

/** @typedef {import('./api.js').ImportProgress} ImportProgress */
/** @typedef {import('./api.js').Bandwidth} Bandwidth */

const KEEP = 60 // samples: half a minute at the engine's two a second
const PHASE = { copy: 'Copying', hash: 'Hashing', announce: 'Announcing', revert: 'Reverting', download: 'Downloading', place: 'Placing', done: '' }

/** @param {number} n */
export const rateText = (n) => sizeText(n) + '/s'

/** @param {import('./api.js').Api} api */
export function createTransfers (api) {
  /** @type {Map<string, ImportProgress>} */
  const jobs = new Map()
  /** @type {Set<string>} jobs told to stop that have not ended yet */
  const stopping = new Set()
  /** @type {number[]} */
  const down = []
  /** @type {number[]} */
  const up = []
  /** @type {{ now: Bandwidth }} */
  const state = { now: { up: 0, down: 0, upRate: 0, downRate: 0, limit: null } }
  /** @type {Set<() => void>} */
  const subs = new Set()
  const poke = () => { for (const f of subs) f() }
  api.on('progress', (/** @type {ImportProgress} */ p) => {
    if (!p.phase) return // a download: the file's row shows it
    if (p.phase === 'done') { jobs.delete(p.id); stopping.delete(p.id) } else jobs.set(p.id, p)
    poke()
  })
  api.on('bandwidth', (/** @type {Bandwidth} */ b) => {
    state.now = b
    down.push(b.downRate); up.push(b.upRate)
    if (down.length > KEEP) { down.shift(); up.shift() }
    poke()
  })
  api.bandwidth().then((b) => { state.now = b; poke() }, () => {})
  return {
    jobs, down, up, stopping,
    get now () { return state.now },
    // A job told to stop says so at once and ends when the engine has stopped it (a file being hashed ends first)
    cancel: (/** @type {string} */ id) => { stopping.add(id); poke(); return api.cancel(id).catch(() => {}) },
    cancelAll: () => { for (const id of jobs.keys()) stopping.add(id); poke(); return api.cancelAll().catch(() => 0) },
    /** @param {() => void} fn */
    subscribe (fn) { subs.add(fn); return () => subs.delete(fn) }
  }
}

/** @typedef {ReturnType<typeof createTransfers>} Transfers */

/** Redraws `el` on every change for as long as it is on the page. @param {Transfers} t @param {HTMLElement} el @param {() => void} draw */
function live (t, el, draw) {
  draw()
  const off = t.subscribe(() => { if (el.isConnected) draw(); else off() })
  return el
}

/** @param {HTMLCanvasElement} cv @param {Transfers} t */
function drawGraph (cv, t) {
  const g = cv.getContext('2d')
  if (!g) return
  const ink = getComputedStyle(cv).color
  const max = Math.max(1, t.now.limit ?? 0, ...t.down, ...t.up)
  g.clearRect(0, 0, cv.width, cv.height)
  g.fillStyle = ink
  const w = cv.width / KEEP
  const at = (/** @type {number} */ v) => Math.round((cv.height - 1) * (1 - v / max))
  t.down.forEach((v, i) => g.fillRect(Math.round((KEEP - t.down.length + i) * w), at(v), Math.max(1, Math.floor(w) - 1), cv.height - at(v)))
  // the upload as 1-pixel steps over the download's bars
  t.up.forEach((v, i) => g.fillRect(Math.round((KEEP - t.up.length + i) * w), at(v), Math.max(1, Math.floor(w) - 1), 1))
  if (t.now.limit) for (let x = 0; x < cv.width; x += 4) g.fillRect(x, at(t.now.limit), 2, 1) // the upload limit, dashed
}

/** @param {Transfers} t @param {number} [width] @param {number} [height] */
function graph (t, width = KEEP * 2, height = 24) {
  const cv = h('canvas', { class: 'graph', width, height, 'aria-hidden': 'true' })
  return cv
}

/** The top bar's button: the rates and a small graph. @param {Transfers} t @param {() => void} onclick */
export function meterButton (t, onclick) {
  const cv = graph(t)
  const text = h('span', { class: 'rates' })
  const btn = h('button', { type: 'button', class: 'meter', 'aria-haspopup': 'dialog', onclick }, cv, text)
  return live(t, btn, () => {
    drawGraph(cv, t)
    const { downRate, upRate, limit } = t.now
    fill(text, icon('down'), rateText(downRate), ' ', icon('upload'), rateText(upRate))
    btn.title = `Download ${rateText(downRate)}, upload ${rateText(upRate)}${limit ? ' (limit ' + rateText(limit) + ')' : ''}. Click for details`
  })
}

/** What a job is, in words. @param {ImportProgress} j */
function jobTitle (j) {
  const n = j.all.count
  const at = Math.min(j.all.files + 1, n)
  const where = j.to ? ` ${j.to}` : ''
  if (j.phase === 'revert' || j.kind === 'revert') return `Reverting ${j.path}`
  if (j.kind === 'download') return n === 1 ? 'Downloading 1 file' : `Downloading file ${at} of ${n}`
  if (j.kind === 'copy' || j.kind === 'move') return `${j.kind === 'copy' ? 'Copying' : 'Moving'} ${n === 1 ? '1 item' : `item ${at} of ${n}`} to${where}`
  return `Adding ${n === 1 ? '1 file' : `file ${at} of ${n}`}${j.to ? ' to' + where : ''}`
}

/** One job's row: what it is, how far, and a Cancel that is always there. @param {Transfers} t @param {ImportProgress} j */
function jobRow (t, j) {
  const stopping = t.stopping.has(j.id)
  const button = h('button', { type: 'button', disabled: stopping, onclick: () => t.cancel(j.id) }, stopping ? 'Stopping…' : 'Cancel')
  if (j.phase === 'revert' || j.kind === 'revert') { // SwarmFS tells nothing while it reverts: a bar with no value, and a way to stop
    return h('div', { class: 'job' }, h('div', { class: 'job-head' }, h('span', null, jobTitle(j)), button), h('progress', { class: 'hb-progress', 'aria-label': jobTitle(j) }))
  }
  const sized = j.all.size > 0
  return h('div', { class: 'job' },
    h('div', { class: 'job-head' }, h('span', null, jobTitle(j)),
      sized ? h('span', { class: 'meta' }, `${sizeText(j.all.done)} of ${sizeText(j.all.size)}`) : null, button),
    h('progress', { class: 'hb-progress', ...(sized || j.all.count > 1 ? { max: sized ? j.all.size : j.all.count, value: sized ? j.all.done : j.all.files } : {}), 'aria-label': 'All of ' + jobTitle(j) }),
    j.path && j.phase !== 'place' ? h('div', { class: 'job-file' }, h('span', { class: 'job-name' }, `${PHASE[j.phase]} ${j.path}`),
      j.phase === 'copy' ? h('progress', { class: 'hb-progress', max: j.size || 1, value: j.done, 'aria-label': 'This file' }) : null) : null)
}

/** The window that asks what to stop when several things run: any of them, or everything. @param {Transfers} t */
function chooser (t) {
  return modal('What do you want to stop?', (close) => {
    /** @type {Set<string>} */
    const picked = new Set()
    const stop = h('button', { type: 'button', disabled: true, onclick: () => { for (const id of picked) t.cancel(id); close(undefined) } }, 'Stop selected')
    const list = h('div', { class: 'stop-list', role: 'group', 'aria-label': 'Running' }, ...[...t.jobs.values()].filter((j) => !t.stopping.has(j.id)).map((j) =>
      h('label', { class: 'stop-item' }, h('input', { type: 'checkbox', onchange: (/** @type {Event} */ e) => {
        if (/** @type {HTMLInputElement} */ (e.target).checked) picked.add(j.id); else picked.delete(j.id)
        stop.disabled = picked.size === 0
        stop.textContent = picked.size ? `Stop selected (${picked.size})` : 'Stop selected'
      } }), h('span', null, jobTitle(j), j.path && j.phase !== 'place' ? h('span', { class: 'meta' }, ' · ' + j.path) : null))))
    return [h('p', { class: 'hint' }, 'Tick what to stop; the rest goes on. What is already added stays.'), list,
      actions(h('button', { type: 'button', onclick: () => close(undefined) }, 'Keep going'), stop,
        h('button', { type: 'button', class: 'primary', onclick: () => { t.cancelAll(); close(undefined) } }, 'Cancel everything'))]
  })
}

/** What is running: imports, downloads, copies, moves, reverts. Each with its Cancel; with several, a way to choose what to stop and, always in view, Cancel everything. @param {Transfers} t */
export function jobList (t) {
  const list = h('div', { class: 'jobs', role: 'status' })
  return live(t, list, () => {
    const all = [...t.jobs.values()]
    fill(list,
      all.length > 1 ? h('div', { class: 'job-bar' }, h('strong', null, `${all.length} things running`),
        h('span', { class: 'row-actions' }, h('button', { type: 'button', onclick: () => { chooser(t) } }, 'Choose what to stop…'),
          h('button', { type: 'button', class: 'primary', onclick: () => t.cancelAll() }, 'Cancel everything'))) : null,
      ...all.map((j) => jobRow(t, j)))
    list.hidden = !all.length
  })
}

/** The Transfers dialog's body: rates, graph, totals and the imports. @param {Transfers} t */
export function transferPanel (t) {
  const cv = graph(t, KEEP * 5, 80)
  const stats = h('dl', { class: 'stats' })
  const box = h('div', { class: 'transfers' }, stats, cv, jobList(t))
  return live(t, box, () => {
    drawGraph(cv, t)
    const n = t.now
    fill(stats,
      h('dt', null, 'Download'), h('dd', null, rateText(n.downRate)),
      h('dt', null, 'Upload'), h('dd', null, rateText(n.upRate) + (n.limit ? ` (limit ${rateText(n.limit)})` : '')),
      h('dt', null, 'Received this session'), h('dd', null, sizeText(n.down)),
      h('dt', null, 'Sent this session'), h('dd', null, sizeText(n.up)))
  })
}
