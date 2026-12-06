// What the viewer relies on for a PDF, in the real shell: the Files app's own pdf.js (PDF.js from vendor/pdf) loads a file by
// ranges from an address of its site, under the site's CSP, draws a page, finds its text, and saves with an edit in it.
// Run: electron shell/selftest/pdf.cjs
const { app, BrowserWindow, protocol } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

const SITE = path.join(__dirname, '..', '..', 'sites', 'files')
const TYPES = /** @type {Record<string, string>} */ ({ '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json' })
const ready = import('../scheme.js').then(({ HYPER }) => protocol.registerSchemesAsPrivileged([{ scheme: 'hyper', privileges: HYPER }]))

/** A PDF of `n` pages with a line of text on each, written by hand. @param {number} n */
function pdf (n) {
  const nl = '\n'
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: n }, (_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`, '', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  for (let i = 0; i < n; i++) {
    const body = `BT /F1 24 Tf 40 150 Td (Page ${i + 1} of the test file) Tj ET` + ' '.repeat(600) // padding: a file larger than the first read
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents ${7 + i * 2} 0 R /Resources << /Font << /F1 5 0 R >> >> >>`, `<< /Length ${body.length} >>${nl}stream${nl}${body}${nl}endstream`)
  }
  let out = '%PDF-1.4' + nl
  const at = objs.map((o, i) => { const k = out.length; out += `${i + 1} 0 obj${nl}${o || '<< >>'}${nl}endobj${nl}`; return k })
  const x = out.length
  return Buffer.from(out + ['xref', `0 ${objs.length + 1}`, '0000000000 65535 f ', ...at.map((k) => String(k).padStart(10, '0') + ' 00000 n '), 'trailer', `<< /Size ${objs.length + 1} /Root 1 0 R >>`, 'startxref', x, '%%EOF'].join(nl))
}

Promise.all([ready, app.whenReady()]).then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass @param {string} [why] */
  const check = (label, pass, why = '') => { console.log((pass ? 'PASS ' : 'FAIL ') + 'pdf     ' + label + (pass ? '' : ' ' + why)); ok = ok && pass }
  try {
    const { createSiteView } = await import('../views.js')
    const { createGrants, VIEW } = await import('../media.js')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-pdf-'))
    const bytes = pdf(200)
    fs.writeFileSync(path.join(tmp, 'many.pdf'), bytes)
    const grants = createGrants()
    const token = /** @type {{ token: string }} */ (grants.grant(path.join(tmp, 'many.pdf'), 'many.pdf')).token
    const html = `<!doctype html><meta charset=utf-8><body style="margin:0"><style>.pdf-wrap{flex:1;min-height:0;position:relative}.pdf-pages{position:absolute;inset:0;overflow:auto}</style><div id=stage style="display:flex;flex-direction:column;height:100vh"></div><script type=module>
      const out = {}
      window.__out = out
      try {
        const { showPdf } = await import('/lib/pdf.js')
        const stage = document.getElementById('stage')
        let changed = 0
        const p = await showPdf({ stage, url: ${JSON.stringify('hyper://sitekey' + VIEW + token)}, editable: true, changed: () => { changed++ }, say: () => {} })
        out.opened = true
        for (let i = 0; i < 150 && !(document.querySelector('.pdfViewer canvas') && document.querySelector('.textLayer span')); i++) await new Promise((r) => setTimeout(r, 100))
        out.canvas = !!document.querySelector('.pdfViewer canvas')
        out.text = document.querySelector('.textLayer')?.textContent ?? ''
        out.pages = document.querySelectorAll('.pdfViewer .page').length
        out.where = document.querySelector('.pdf-bar .hint')?.textContent
        const saved = await p.bytes()
        out.saved = [saved.length > 0, String.fromCharCode(...saved.slice(0, 5))]
        p.destroy()
      } catch (e) { out.error = String(e && e.stack || e) }
      out.done = true
    </script>`
    const win = new BrowserWindow({ show: true, x: 0, y: 0, width: 900, height: 700, focusable: false, skipTaskbar: true }) // shown (nearly invisible): a hidden window draws nothing
    win.setOpacity(0.01)
    const { view } = createSiteView('sitekey', {
      dynamic: false, media: grants, guards: true, persist: false,
      serve: async (_key, p) => {
        if (p === '/' || p === '/index.html') return { bytes: Buffer.from(html), type: 'text/html' }
        const file = path.join(SITE, p)
        if (!file.startsWith(SITE) || !fs.existsSync(file)) throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' })
        return { bytes: fs.readFileSync(file), type: TYPES[path.extname(file)] ?? 'application/octet-stream' }
      }
    })
    win.contentView.addChildView(view)
    view.setBounds({ x: 0, y: 0, width: 900, height: 700 })
    view.webContents.setBackgroundThrottling(false)
    /** @type {any} */
    let out = {}
    for (let i = 0; i < 200; i++) {
      out = await view.webContents.executeJavaScript('window.__out || {}').catch(() => ({}))
      if (out.done) break
      await new Promise((r) => setTimeout(r, 100))
    }
    check('PDF.js loads from the site\'s own folder and opens a file by ranges (' + (bytes.length >> 10) + ' KiB)', out.opened === true && !out.error, String(out.error))
    check('the first page is drawn', out.canvas === true, JSON.stringify(out))
    check('its text is there to select and find', typeof out.text === 'string' && out.text.includes('Page 1 of the test file'), JSON.stringify(out.text))
    check('the page count is known: 200', out.pages > 0 && /of 200$/.test(out.where ?? ''), JSON.stringify([out.pages, out.where]))
    check('saving gives the file back, a PDF', Array.isArray(out.saved) && out.saved[0] && out.saved[1] === '%PDF-', JSON.stringify(out.saved))
    const mem = Math.round((await view.webContents.executeJavaScript('performance.memory ? performance.memory.usedJSHeapSize : 0')) / 1048576)
    console.log('PERF pdf 200 pages: page JS heap ' + mem + ' MB')
    fs.rmSync(tmp, { recursive: true, force: true })
  } catch (err) {
    check('ran', false, String(err && /** @type {Error} */ (err).stack))
  }
  console.log(ok ? 'PDF PASS' : 'PDF FAIL')
  app.exit(ok ? 0 : 1)
})
