// The theme's app components (shell/ui/theme.css) on a sample page with no stylesheet of its own: at wide,
// medium and narrow widths, light and dark, the page never scrolls as a whole, the layout is the one the
// breakpoint names, touch targets are 40px on narrow, and the menu answers the keyboard (sites/menu.js).
// LAYOUT_SHOTS=<folder> also saves a screenshot of each case.
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..')
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(ROOT, p), 'utf-8')
// the module without its exports, so the data: page can run it
const MENU = read('sites/menu.js').replace(/^export /gm, '')
const ROWS = Array.from({ length: 40 }, (_, i) => `<div class="hb-row" role="option" tabindex="0" style="grid-template-columns: 1fr 80px 120px 80px" ${i === 2 ? 'aria-selected="true"' : ''}><span>file-${i}.txt</span><span>${i} KB</span><span>today</span><span class="hb-avatars"><span class="hb-avatar">ab</span><span class="hb-avatar">cd</span></span></div>`).join('')

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<body class="hb-app"><div class="hb-panels" id="p">
  <aside class="hb-sidebar" id="sb"><div class="hb-tabs" role="tablist"><button role="tab" aria-selected="true">Files</button><button role="tab">Bin</button></div>
    <p><button>New space</button></p><label>Sync <input type="checkbox" class="hb-switch" role="switch" checked></label></aside>
  <main class="hb-content" style="display:flex;flex-direction:column"><div class="hb-chips"><button class="hb-chip" aria-pressed="true">All</button><button class="hb-chip" aria-pressed="false">On this device</button>
    <span class="hb-seg"><button aria-pressed="true">List</button><button>Grid</button></span><span class="hb-badge is-on">3</span><button id="more">More</button></div>
    <progress class="hb-progress" value="40" max="100"></progress>
    <div id="rows" role="listbox" style="flex:1 1 0;min-height:0;overflow:auto">${ROWS}</div></main>
  <aside class="hb-side" id="side"><h3>People</h3><div class="hb-empty"><h3>Nobody yet</h3><p>Invite someone.</p></div></aside>
  <nav class="hb-nav"><button aria-current="page">Home</button><button>Files</button><button>Bin</button></nav>
</div>
<div class="hb-menu" id="m" hidden><button>Open</button><button disabled>Rename</button><hr><button>Delete</button></div>
<dialog class="hb-dialog" id="d"><h2>Invite</h2><p>Text</p><button>Close</button></dialog>
<script>${MENU}
let from = null
const m = document.getElementById('m')
const close = () => { m.hidden = true; from?.focus() }
onContextMenu(document.getElementById('rows'), (x, y, t) => { from = t.closest('.hb-row'); m.hidden = false; m.style.cssText = 'position:fixed;left:' + x + 'px;top:' + y + 'px'; menuKeys(m, close) })
</script>`

// an app that doesn't use the components (the IDE, Chat) must look as before them: the same pixels with the block cut out
const THEME = read('shell/ui/theme.css')
const BEFORE = THEME.replace(/\/\* Components for apps[\s\S]*$/, '').replace(':not(script, dialog)', ':not(script)')
const PLAIN = '<!doctype html><meta charset="utf-8"><body class="hb-app"><div id="app"><h1>Plain</h1><p>Text <a href="#">link</a> <button>Go</button> <button aria-pressed="true">On</button> <input value="x"> <label><input type="checkbox"> opt</label> <select><option>a</option></select></p><ul><li>one</li><li>two</li></ul><aside>note</aside><table><tr><th>a</th><td>b</td></tr></table><div hidden>gone</div><div role="tablist"><button role="tab" aria-selected="true">T</button></div><dialog>d</dialog></div>'

// a page with its own CSS (the Files app): no default theme, the components all the same
const STYLED = PAGE.replace('<body class="hb-app">', '<style>:root { color-scheme: light dark } html, body { height: 100%; margin: 0 } body { display: flex; flex-direction: column } #p { flex: 1; min-height: 0 }</style><body class="hb-app">')

/** @type {Array<[string, number]>} */
const WIDTHS = [['wide', 1200], ['medium', 900], ['narrow', 600]]

app.whenReady().then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass */
  const check = (label, pass) => { console.log((pass ? 'PASS ' : 'FAIL ') + 'layout  ' + label); ok = ok && pass }
  check('the baseline is the theme without the components', BEFORE.length < THEME.length - 3000 && !BEFORE.includes('hb-chip'))
  const shots = process.env.LAYOUT_SHOTS
  if (shots) fs.mkdirSync(shots, { recursive: true })
  const w = new BrowserWindow({ width: 1200, height: 700, show: false, useContentSize: true })
  const js = (/** @type {string} */ code) => w.webContents.executeJavaScript(code)
  const frame = () => js('new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 100))')
  const key = async (/** @type {string} */ keyCode, /** @type {string[]} */ modifiers = []) => {
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: /** @type {any} */ (modifiers) }) // any: Electron's modifier names
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: /** @type {any} */ (modifiers) })
    await frame()
  }
  for (const [theme, kind, page] of /** @type {Array<['light' | 'dark', string, string]>} */ ([['light', 'no stylesheet', PAGE], ['dark', 'no stylesheet', PAGE], ['light', 'own stylesheet', STYLED], ['dark', 'own stylesheet', STYLED]])) {
    nativeTheme.themeSource = theme
    for (const [name, width] of WIDTHS) {
      const at = `${kind}, ${name} (${width}px), ${theme}`
      w.setContentSize(width, 700)
      const grab = async (/** @type {string} */ css) => {
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PLAIN))
        await w.webContents.insertCSS(css, { cssOrigin: 'user' })
        await frame()
        return (await w.webContents.capturePage()).toBitmap()
      }
      if (width >= 700) check(`${at}: an app without the components looks as before`, (await grab(BEFORE)).equals(await grab(THEME)))
      else {
        // the old apps (no CSS of their own) get the touch targets: controls 40px, the checkbox 24px with its label
        await grab(THEME)
        const t = await js(`(() => { const h = (s) => document.querySelector(s).getBoundingClientRect().height
          return [h('button'), h('input[value]'), h('select'), h('input[type=checkbox]'), h('label')] })()`)
        check(`${at}: an app without the components gets 40px controls and a 24px checkbox`, t[0] >= 40 && t[1] >= 40 && t[2] >= 40 && t[3] >= 24 && t[4] >= 40)
      }
      await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page))
      await w.webContents.insertCSS(THEME, { cssOrigin: 'user' })
      await frame()
      /** @type {{ whole: boolean, sidebar: string, side: string, nav: string, small: number, rowsScroll: boolean }} */
      const r = await js(`(() => {
        const d = document.documentElement, b = document.body, disp = (s) => getComputedStyle(document.querySelector(s)).display
        const small = [...document.querySelectorAll('button, .hb-row')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40).length
        return { whole: d.scrollWidth <= innerWidth && d.scrollHeight <= innerHeight && b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight,
          sidebar: disp('#sb'), side: disp('#side'), nav: disp('.hb-nav'), small, rowsScroll: rows.scrollHeight > rows.clientHeight }
      })()`)
      check(`${at}: the page never scrolls as a whole`, r.whole)
      check(`${at}: the list scrolls inside`, r.rowsScroll)
      check(`${at}: sidebar ${width < 700 ? 'is a drawer' : 'shows'}`, (r.sidebar === 'none') === width < 700)
      check(`${at}: side panel ${width < 1100 ? 'is a slide-over' : 'shows'}`, (r.side === 'none') === width < 1100)
      check(`${at}: bottom nav ${width < 700 ? 'shows' : 'is hidden'}`, (r.nav === 'none') === width >= 700)
      if (width < 700) check(`${at}: touch targets are 40px`, r.small === 0)
      // open the slide-over and the drawer: still no page scroll
      if (shots) fs.writeFileSync(path.join(shots, `${kind.split(" ")[0]}-${name}-${theme}.png`), (await w.webContents.capturePage()).toPNG())
      await js("document.getElementById('side').classList.add('is-open'); document.getElementById('sb').classList.add('is-open')")
      await frame()
      check(`${at}: slide-over and drawer open, no page scroll`, await js('document.documentElement.scrollWidth <= innerWidth && document.body.scrollHeight <= document.body.clientHeight'))
      await js("document.getElementById('side').classList.remove('is-open'); document.getElementById('sb').classList.remove('is-open'); document.getElementById('d').showModal(); 0")
      await frame()
      check(`${at}: modal dialog fits`, await js("(() => { const q = document.getElementById('d').getBoundingClientRect(); return q.left >= 0 && q.right <= innerWidth && q.top >= 0 && q.bottom <= innerHeight })()"))
      if (shots) fs.writeFileSync(path.join(shots, `${kind.split(" ")[0]}-${name}-${theme}-dialog.png`), (await w.webContents.capturePage()).toPNG())
      await js("document.getElementById('d').close(); 0")
      if (name === 'wide' && theme === 'light') {
        // the menu: Shift+F10 opens it on the focused row, arrows wrap past the disabled item, Escape closes and gives the focus back
        await js("document.querySelectorAll('.hb-row')[3].focus(); 0")
        await key('F10', ['shift'])
        const item = () => js('document.activeElement.textContent')
        check('menu: Shift+F10 opens it on the first item', !(await js('m.hidden')) && (await item()) === 'Open')
        await key('Down')
        check('menu: arrows skip the disabled item', (await item()) === 'Delete')
        await key('Down')
        check('menu: arrows wrap', (await item()) === 'Open')
        await key('Escape')
        check('menu: Escape closes it and the row has the focus back', (await js('m.hidden')) && (await js('document.activeElement.className')) === 'hb-row')
        await js("document.querySelectorAll('.hb-row')[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true })); 0")
        check('menu: the Menu key opens it', !(await js('m.hidden')))
      }
    }
  }
  console.log(ok ? 'LAYOUT PASS' : 'LAYOUT FAIL')
  app.exit(ok ? 0 : 1)
}).catch((err) => { console.error(err); app.exit(1) })
