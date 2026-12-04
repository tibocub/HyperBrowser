// What moves: the imports under way (the copy, the hashing, the announce) and the swarm's bandwidth, from the
// 'progress' and 'bandwidth' events. In memory only.

import { h, fill } from './dom.js'
import { icon } from './icon.js'
import { sizeText } from './logic.js'

/** @typedef {import('./api.js').ImportProgress} ImportProgress */
/** @typedef {import('./api.js').Bandwidth} Bandwidth */

const KEEP = 60 // samples: half a minute at the engine's two a second
const PHASE = { copy: 'Copying', hash: 'Hashing', announce: 'Announcing', revert: 'Reverting', done: '' }

/** @param {number} n */
export const rateText = (n) => sizeText(n) + '/s'

/** @param {import('./api.js').Api} api */
export function createTransfers (api) {
  /** @type {Map<string, ImportProgress>} */
  const jobs = new Map()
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
    if (p.phase === 'done') jobs.delete(p.id)
    else jobs.set(p.id, p)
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
    jobs, down, up,
    get now () { return state.now },
    cancel: (/** @type {string} */ id) => api.cancel(id).catch(() => {}),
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

/** The imports under way: an overall bar, the current file's, and Cancel. @param {Transfers} t */
export function jobList (t) {
  const list = h('div', { class: 'jobs', role: 'status' })
  return live(t, list, () => {
    fill(list, ...[...t.jobs.values()].map((j) => {
      if (j.phase === 'revert') { // SwarmFS tells nothing while it reverts: a bar with no value, and a way to stop
        return h('div', { class: 'job' }, h('div', { class: 'job-head' }, h('span', null, `Reverting ${j.path}`), h('button', { type: 'button', onclick: () => t.cancel(j.id) }, 'Cancel')),
          h('progress', { class: 'hb-progress', 'aria-label': 'Reverting ' + j.path }))
      }
      const file = Math.min(j.all.files + 1, j.all.count)
      const cancelable = j.phase === 'copy' || j.phase === 'hash' // the file being hashed is added anyway; the ones after it are not
      return h('div', { class: 'job' },
        h('div', { class: 'job-head' }, h('span', null, `Adding ${j.all.count === 1 ? '1 file' : `file ${file} of ${j.all.count}`}`),
          h('span', { class: 'meta' }, `${sizeText(j.all.done)} of ${sizeText(j.all.size)}`),
          h('button', { type: 'button', disabled: !cancelable, title: cancelable ? '' : 'Can be stopped between files', onclick: () => t.cancel(j.id) }, 'Cancel')),
        h('progress', { class: 'hb-progress', max: j.all.size || 1, value: j.all.done, 'aria-label': 'All files' }),
        h('div', { class: 'job-file' }, h('span', { class: 'job-name' }, `${PHASE[j.phase]} ${j.path}`),
          j.phase === 'copy' ? h('progress', { class: 'hb-progress', max: j.size || 1, value: j.done, 'aria-label': 'This file' }) : h('progress', { class: 'hb-progress', 'aria-label': 'This file' })))
    }))
    list.hidden = !t.jobs.size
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
