// A PDF in the viewer: PDF.js (vendor/pdf, Apache-2.0) draws the pages, selects and finds text, and fills forms; for who can
// write, its annotation editor adds highlights, text and drawings. The bytes come by range from the address `api.view`
// gave (a file not held yet is read as it arrives), so a big file shows its first page before the rest is here. `bytes()` is the
// file with the edits in it, for a save.

import { h, fill } from './dom.js'
import { icon } from './icon.js'

const VENDOR = new URL('../vendor/pdf/', import.meta.url).href
const FIRST = 64 * 1024 // read before the page count is known: PDF.js asks for the ranges it needs after
const MODES = /** @type {const} */ ({ highlight: 'HIGHLIGHT', text: 'FREETEXT', draw: 'INK' })

/** @type {Promise<[any, any]> | null} the two modules, loaded when the first PDF opens (any: untyped bundles) */
let loaded = null
function load () {
  // the viewer's components read the library from the global, so it is there before they are loaded
  loaded ??= import('../vendor/pdf/pdf.min.mjs').then(async (lib) => {
    /** @type {any} */ (globalThis).pdfjsLib = lib
    const web = await import('../vendor/pdf/pdf_viewer.mjs')
    lib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs'
    if (!document.querySelector('link[data-pdf]')) document.head.append(h('link', { rel: 'stylesheet', href: VENDOR + 'pdf_viewer.css', 'data-pdf': '' }))
    return /** @type {[any, any]} */ ([lib, web])
  })
  return loaded
}

/**
 * The file as PDF.js takes it: the first bytes now and a transport that asks for any range later, or all of it when it is all there.
 * @param {any} lib @param {string} url @param {AbortSignal} signal
 */
async function source (lib, url, signal) {
  const first = await fetch(url, { headers: { Range: `bytes=0-${FIRST - 1}` }, signal })
  if (!first.ok) throw Object.assign(new Error('The file could not be read.'), { code: 'NOT_AVAILABLE' })
  const total = Number(first.headers.get('content-range')?.split('/')[1])
  const head = new Uint8Array(await first.arrayBuffer())
  if (!total || head.length >= total) return { data: head }
  const range = new lib.PDFDataRangeTransport(total, head)
  range.requestDataRange = (/** @type {number} */ begin, /** @type {number} */ end) => {
    fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal }).then((r) => r.arrayBuffer()).then((b) => range.onDataRange(begin, new Uint8Array(b)), () => {})
  }
  return { range, length: total }
}

/**
 * @param {object} o
 * @param {HTMLElement} o.stage where it goes
 * @param {string} o.url the file's address in this site
 * @param {boolean} o.editable the person may write the file: the annotation editor is there
 * @param {() => void} o.changed an edit was made
 * @param {(text: string) => void} o.say the status line
 * @returns {Promise<{ bytes: () => Promise<Uint8Array>, destroy: () => void, saved: () => void }>}
 */
export async function showPdf ({ stage, url, editable, changed, say }) {
  const [lib, web] = await load()
  const stop = new AbortController()
  const pages = h('div', { class: 'pdf-pages' })
  const viewer = h('div', { class: 'pdfViewer' })
  pages.append(viewer)
  const eventBus = new web.EventBus()
  const links = new web.PDFLinkService({ eventBus })
  const view = new web.PDFViewer({
    container: pages, viewer, eventBus, linkService: links,
    annotationEditorMode: editable ? lib.AnnotationEditorType.NONE : lib.AnnotationEditorType.DISABLE
  })
  links.setViewer(view)

  const where = h('span', { class: 'hint', role: 'status' }, '')
  const button = (/** @type {string} */ label, /** @type {() => void} */ run, /** @type {string} */ name) => h('button', { type: 'button', 'aria-label': label, title: label, onclick: run }, icon(name))
  const zoomBy = (/** @type {number} */ f) => { view.currentScale = Math.max(0.25, Math.min(5, view.currentScale * f)) }
  /** @type {Record<string, HTMLButtonElement>} */
  const tools = {}
  const bar = h('div', { class: 'pdf-bar' },
    button('Previous page', () => view.previousPage(), 'back'),
    button('Next page', () => view.nextPage(), 'forward'),
    where,
    h('button', { type: 'button', onclick: () => zoomBy(1 / 1.25), 'aria-label': 'Zoom out', title: 'Zoom out' }, '−'),
    h('button', { type: 'button', onclick: () => zoomBy(1.25), 'aria-label': 'Zoom in', title: 'Zoom in' }, '+'),
    h('button', { type: 'button', onclick: () => { view.currentScaleValue = 'page-width' } }, 'Fit width'))
  if (editable) {
    for (const [name, label] of /** @type {const} */ ([['highlight', 'Highlight'], ['text', 'Text'], ['draw', 'Draw']])) {
      tools[name] = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => pick(name) }, label)
      bar.append(tools[name])
    }
  }
  /** @param {string} name the tool, or the one pressed again: none */
  function pick (name) {
    const on = tools[name].getAttribute('aria-pressed') !== 'true'
    for (const [n, b] of Object.entries(tools)) b.setAttribute('aria-pressed', String(on && n === name))
    view.annotationEditorMode = { mode: on ? lib.AnnotationEditorType[MODES[/** @type {keyof typeof MODES} */ (name)]] : lib.AnnotationEditorType.NONE }
  }
  fill(stage, bar, h('div', { class: 'pdf-wrap' }, pages))

  const count = () => fill(where, `${view.currentPageNumber} of ${view.pagesCount}`)
  eventBus.on('pagesinit', () => { view.currentScaleValue = 'page-width'; count() })
  eventBus.on('pagechanging', count)

  const src = await source(lib, url, stop.signal)
  const task = lib.getDocument({
    ...src, cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/',
    isEvalSupported: false // the page's CSP has no eval anyway
  })
  const pdf = await task.promise
  view.setDocument(pdf)
  links.setDocument(pdf, null)
  if (editable) pdf.annotationStorage.onSetModified = () => changed()
  say(editable ? '' : 'Read only')
  return {
    bytes: () => pdf.annotationStorage.size ? pdf.saveDocument() : pdf.getData(), // saveDocument warns when nothing was edited
    saved: () => pdf.annotationStorage.resetModified?.(),
    destroy: () => { stop.abort(); view.setDocument(null); task.destroy() }
  }
}
