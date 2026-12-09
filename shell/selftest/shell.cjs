// The shell's own page (shell/ui) on made-up state, at phone sizes: the bar fits (three buttons, the tab list a
// sheet), the desktop flows and opens on a tap, menus and dialogs end inside the window and scroll, targets are
// 44px; the wide window is as before. The phone is emulated the way chat.cjs does (touch events, coarse pointer). SHELL_SHOTS=<folder> saves two screenshots.
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')

const UI = path.join(__dirname, '..', 'ui')
/** @type {Array<[string, number, number, boolean]>} */
const SIZES = [['360x740', 360, 740, true], ['412x915', 412, 915, true], ['740x360', 740, 360, true], ['740x360 with a mouse', 740, 360, false]]

app.whenReady().then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass @param {unknown} [why] */
  const check = (label, pass, why = '') => { console.log((pass ? 'PASS ' : 'FAIL ') + 'shell   ' + label + (pass ? '' : ' ' + why)); ok = ok && pass }
  nativeTheme.themeSource = 'light'
  const w = new BrowserWindow({ width: 360, height: 740, show: false, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'shell-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  /** @type {string[]} */
  const errors = []
  w.webContents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message) })
  const js = (/** @type {string} */ code) => w.webContents.executeJavaScript(code)
  const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (/** @type {string} */ cond) => { for (let i = 0; i < 100; i++) { if (await js(`!!(${cond})`).catch(() => false)) return true; await wait(50) } return false }
  const load = async (/** @type {string} */ file = 'index.html') => {
    await w.loadFile(path.join(UI, file))
    if (file === 'index.html') await until("document.querySelector('#grid li')")
    await wait(150)
  }
  /** The `[left, top, right, bottom, width, height]` of the first match, or null. */
  const box = (/** @type {string} */ sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } })()`)
  /** Heights of the visible controls in `root`. */
  const heights = (/** @type {string} */ root, /** @type {string} */ what = 'button, summary, textarea, input:not([type=checkbox])') => js(`[...document.querySelectorAll(${JSON.stringify(what.split(', ').map((q) => root + ' ' + q).join(', '))})].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10)`)
  const click = async (/** @type {string} */ sel) => { await js(`document.querySelector(${JSON.stringify(sel)}).click(); 0`); await wait(120) }
  const sent = (/** @type {string} */ op) => js(`frame.sent.filter((s) => s.op === ${JSON.stringify(op)}).length`)
  const inside = (/** @type {{ l: number, t: number, r: number, b: number } | null} */ b, /** @type {number} */ width, /** @type {number} */ height) => !!b && b.l >= 0 && b.t >= 0 && b.r <= width && b.b <= height
  const dbg = w.webContents.debugger
  await w.loadURL("about:blank")
  dbg.attach()

  for (const [name, width, height, coarse] of SIZES) {
    const at = (/** @type {string} */ what) => `${what}, ${name}`
    const narrow = width < 700 || (coarse && height <= 500) // ui.css's phone query
    w.setContentSize(width, height)
    await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: coarse, maxTouchPoints: 1 })
    await load()
    check(at('no horizontal scroll (page, bar, toolbar' + (narrow ? ', desktop)' : '; the wide desktop scrolls sideways, as before)')), await js(`[document.documentElement, document.body, ...['top', 'toolbar', ...(${narrow} ? ['desktop'] : [])].map((id) => document.getElementById(id))].every((e) => e.scrollWidth <= (e === document.documentElement ? innerWidth : e.clientWidth))`))
    const bar = await js("[...document.querySelectorAll('#top > *')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().right))")
    if (process.env.SHELL_SHOTS && name === '360x740') { fs.mkdirSync(process.env.SHELL_SHOTS, { recursive: true }); fs.writeFileSync(path.join(process.env.SHELL_SHOTS, 'desktop.png'), (await w.webContents.capturePage()).toPNG()) }
    check(at('the bar fits the window'), Math.max(...bar) <= width, bar.join())
    check(at(narrow ? 'bar: window buttons and drag area hidden, tab count shown' : 'bar: tabs and window buttons shown, no tab count'),
      await js(`(() => { const shown = (id) => !!document.getElementById(id).offsetParent; return ${narrow} ? !shown('win') && !shown('drag') && !shown('tabs') && document.getElementById('tabs-n').textContent === '4 tabs' : shown('win') && shown('tabs') && !shown('tabs-btn') })()`))
    if (coarse) {
      const tall = await js("['hb', 'plus', 'tabs-btn', 'back', 'forward', 'reload', 'address', 'star', 'bell'].filter((id) => document.getElementById(id).offsetParent).map((id) => [id, Math.round(document.getElementById(id).getBoundingClientRect().height)]).filter(([, h]) => h < 44).join()")
      check(at('toolbar and bar targets are 44px'), tall === '', tall)
    }
    // the desktop
    const icons = await js("[...document.querySelectorAll('#grid .icon')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)] })")
    check(at('desktop: ' + (narrow ? 'every icon is in view (stored columns ignored)' : 'icons on their stored columns, eight wide')), narrow ? icons.every((/** @type {number[]} */ [l, r]) => l >= 0 && r <= width) : icons.some((/** @type {number[]} */ [, r]) => r > 700) && (await js("getComputedStyle(grid).gridTemplateColumns.split(' ').length")) === 8, icons.join('|'))
    check(at(narrow ? 'desktop: no drag and drop' : 'desktop: icons can be dragged'), (await js("document.querySelector('#grid .icon').draggable")) === !narrow)
    await click('#grid .icon')
    check(at(coarse ? 'desktop: one tap opens an icon' : 'desktop: one click only selects'), (await sent('icon.open')) === (coarse ? 1 : 0))
    if (narrow) {
      check(at('desktop: no "…" under the icons (a long press opens the menu)'), (await js("document.querySelectorAll('#grid .more').length")) === 0)
      await js("document.querySelector('#grid .icon').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 80 })); 0")
      check(at('desktop: the icon menu opens inside the window, with Move'), inside(await box('#ctx'), width, height) && (await js("!document.querySelector('#ctx [data-act=move]').hidden")))
      check(at('desktop: the icon menu rows are 44px'), (await heights('#ctx', '.item')).every((/** @type {number} */ h) => h >= 44))
      await js("document.getElementById('backdrop').click(); 0")
      // the tab sheet
      await click('#tabs-btn')
      const rows = await heights('#sheet', '.trow')
      const xs = await js("[...document.querySelectorAll('#sheet .x')].map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height) })")
      check(at('sheet: four rows of 48px, a 44px close button on each site'), rows.length === 4 && rows.every((/** @type {number} */ h) => h === 48) && xs.length === 3 && xs.every((/** @type {number} */ n) => n >= 44), rows.join() + ' / ' + xs.join())
      if (process.env.SHELL_SHOTS && name === '360x740') fs.writeFileSync(path.join(process.env.SHELL_SHOTS, 'sheet.png'), (await w.webContents.capturePage()).toPNG())
      check(at('sheet: inside the window'), inside(await box('#sheet'), width, height))
      await click('#sheet .x')
      check(at('sheet: × closes that tab'), (await sent('close')) === 1)
      await click('#sheet .trow:nth-child(3) .go')
      check(at('sheet: a tap switches and closes the sheet'), (await sent('select')) === 1 && !(await box('#sheet')))
    }
    // menus and dialogs
    /** @param {string} label @param {string} sel @param {string} trigger */
    const dialog = async (label, sel, trigger) => {
      await click(trigger)
      const b = await box(sel)
      check(at(label + ': inside the window'), inside(b, width, height), JSON.stringify(b))
      if (coarse) check(at(label + ': targets are 44px'), (await heights(sel, sel === '#menu' || sel === '#notes' ? '.item, .choice' : 'button, summary, textarea, input:not([type=checkbox])')).every((/** @type {number} */ h) => h >= 44), (await heights(sel)).join())
      if (sel[1] !== 'm' && sel !== '#notes') { // a window: its Close button can be scrolled to
        await js(`document.querySelector(${JSON.stringify(sel + ' .row:last-child button')}).scrollIntoView(); 0`)
        check(at(label + ': Close can be reached'), inside(await box(sel + ' .row:last-child button'), width, height))
      }
      return b
    }
    await dialog('app menu', '#menu', '#hb')
    check(at('app menu: scrolls when it is taller than the window'), await js("menu.scrollHeight <= menu.clientHeight || getComputedStyle(menu).overflowY === 'auto'"))
    await js("document.getElementById('backdrop').click(); 0")
    await dialog('notifications', '#notes', '#bell')
    await js("document.getElementById('backdrop').click(); 0")
    await click('#hb')
    await dialog('identities', '#identities', '#m-ids')
    await click('#id-close')
    await click('#hb')
    await click('#m-config')
    check(at('configuration: inside the window'), inside(await box('#config'), width, height))
    await js("document.querySelector('#cf-close').scrollIntoView(); 0")
    check(at('configuration: Close can be reached'), inside(await box('#cf-close'), width, height))
    if (coarse) check(at('configuration: targets are 44px'), (await heights('#config', 'button, input:not([type=checkbox])')).every((/** @type {number} */ h) => h >= 44))
    await dialog('devices', '#devices', '#cf-devices')
    await click('#dv-close')
    await click('#hb')
    await click('#m-config')
    await dialog('circles', '#circles', '#cf-circles')
    await click('#cl-close')
    check(at('no horizontal scroll with dialogs'), await js('document.documentElement.scrollWidth <= innerWidth'))
    check(at('no script error'), errors.length === 0, errors[0])
  }
  await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false })
  w.setContentSize(1200, 700)
  await load()
  check('wide: eight columns, tabs and window buttons, 28px tools, nothing 44px forced', await js("getComputedStyle(grid).gridTemplateColumns.split(' ').length === 8 && !!win.offsetParent && !!tabs.offsetParent && !tabs_btn().offsetParent && Math.round(back.getBoundingClientRect().height) === 28; function tabs_btn () { return document.getElementById('tabs-btn') }"))
  await load('split.html')
  check('split handle: touch-action none, and a viewport meta on both pages', (await js("getComputedStyle(document.getElementById('h')).touchAction")) === 'none' &&
    ['index.html', 'split.html'].every((f) => fs.readFileSync(path.join(UI, f), 'utf-8').includes('<meta name="viewport" content="width=device-width, initial-scale=1">')))
  console.log(ok ? 'SHELL PASS' : 'SHELL FAIL')
  app.exit(ok ? 0 : 1)
}).catch((err) => { console.error(err); app.exit(1) })
