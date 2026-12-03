// The Chat app (sites/chat, on the stub of scripts/chat-preview.html) at phone sizes: the list or the
// conversation, never both; no horizontal scroll; the conversation column is readable; the "…" menus are 44px
// targets; Back returns to the list; on a phone the composer is capped in landscape. The theme is injected the
// way the shell does.
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const ROOT = path.join(__dirname, '..', '..')
const PAGE = pathToFileURL(path.join(ROOT, 'scripts', 'chat-preview.html')).href
const THEME = fs.readFileSync(path.join(ROOT, 'shell', 'ui', 'theme.css'), 'utf-8')
/** @type {Array<[string, number, number]>} */
const SIZES = [['360x740', 360, 740], ['412x915', 412, 915], ['740x360', 740, 360]]

app.whenReady().then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass @param {string} [why] */
  const check = (label, pass, why = '') => { console.log((pass ? 'PASS ' : 'FAIL ') + 'chat    ' + label + (pass ? '' : ' ' + why)); ok = ok && pass }
  nativeTheme.themeSource = 'light'
  const w = new BrowserWindow({ width: 360, height: 740, show: false, useContentSize: true, webPreferences: { backgroundThrottling: false } })
  /** @type {string[]} */
  const errors = []
  w.webContents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message) })
  const js = (/** @type {string} */ code) => w.webContents.executeJavaScript(code)
  const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (/** @type {string} */ cond) => { for (let i = 0; i < 160; i++) { if (await js(`!!(${cond})`).catch(() => false)) return true; await wait(50) } return false }
  const scrolls = () => js('document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > document.body.clientWidth')
  const load = async (/** @type {string} */ query) => {
    await w.loadURL(PAGE + query)
    await w.webContents.insertCSS(THEME, { cssOrigin: 'user' })
    await until("document.querySelector('nav a[href]')")
    await wait(150)
  }
  /** Size of the first element matching `sel`. */
  const box = (/** @type {string} */ sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right } })()`)
  const D = 'd'.repeat(64)
  const G = 'g'.repeat(64)

  for (const [name, width, height] of SIZES) {
    const at = (/** @type {string} */ what) => `${what}, ${name}`
    const phone = width < 700
    w.setContentSize(width, height)
    // the list
    await load('')
    check(at('list: no horizontal scroll'), !(await scrolls()))
    const nav = await box('nav')
    check(at(phone ? 'list: the list is full width' : 'list: the list is beside the conversation'), phone ? nav.w >= width - 80 : nav.w <= 230)
    // a conversation: opened from the list by a tap
    await js("[...document.querySelectorAll('nav a')].find((a) => a.textContent.includes('Garden')).click(); 0")
    await until("document.querySelector('[data-key]')")
    await wait(200)
    check(at('conversation: no horizontal scroll'), !(await scrolls()))
    const list = await box('[data-key]')
    check(at('conversation: the messages column is readable'), list.w >= 240, 'width ' + list.w)
    check(at(phone ? 'conversation: the list is hidden' : 'conversation: the list is still shown'), (await js("getComputedStyle(document.querySelector('nav')).display === 'none'")) === phone)
    const area = await box('textarea')
    check(at('conversation: the composer fits'), area.right <= width, 'right ' + area.right)
    if (height < 500) check(at('conversation: the composer is capped, messages keep room'), area.h <= 70 && list.h >= 80, `textarea ${area.h}, messages ${list.h}`)
    if (phone) {
      const sum = await js("[...document.querySelectorAll('summary')].filter((s) => s.offsetParent).map((s) => { const r = s.getBoundingClientRect(); return Math.min(r.width, r.height) })")
      check(at('conversation: the "…" menus are 44px targets'), sum.length >= 2 && sum.every((/** @type {number} */ n) => n >= 44), sum.join(','))
      const back = await box('[aria-label="Back to the conversations"]')
      check(at('conversation: Back is a 44px target'), !!back && back.w >= 44 && back.h >= 44)
      // the About box and its select stay inside the window
      await js("document.querySelector('[aria-label=\"About this conversation\"]').click(); 0")
      await wait(200)
      const about = await box('details[open] > div')
      const select = await box('details[open] select')
      check(at('About: the box and its select stay inside'), !!about && !!select && about.right <= width && select.right <= width, `box ${about?.right} select ${select?.right}`)
      check(at('About: no horizontal scroll'), !(await scrolls()))
      await js("document.querySelector('[aria-label=\"About this conversation\"]').click(); 0")
      // Back: the list returns, the shell's Back button does the same
      await js("document.querySelector('[aria-label=\"Back to the conversations\"]').click(); 0")
      await until("getComputedStyle(document.querySelector('nav')).display !== 'none'")
      check(at('Back shows the list'), (await js("!document.querySelector('[data-key]')")) && (await box('nav')).w >= width - 80)
      await js("[...document.querySelectorAll('nav a')].find((a) => a.textContent.includes('Garden')).click(); 0")
      await until("document.querySelector('[data-key]')")
      await js('history.back(); 0')
      await until("!document.querySelector('[data-key]')")
      check(at('the shell Back button shows the list'), !(await js("document.querySelector('[data-key]')")))
      // Enter is a new line on a touch screen (emulated here), Send sends
      await js("[...document.querySelectorAll('nav a')].find((a) => a.textContent.includes('Alex')).click(); 0")
      await until("document.querySelector('[data-key]')")
      check(at('direct conversation: no horizontal scroll'), !(await scrolls()))
    }
    check(at('no script error'), errors.length === 0, errors[0])
    
  }
  // Enter: a new line on a touch screen (the emulated one), a send with a mouse
  const dbg = w.webContents.debugger
  dbg.attach()
  const pressEnter = () => js("document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); 0")
  const arm = async () => { await until("document.querySelector('textarea')"); await wait(400); await js("window.sent = 0; document.querySelector('textarea').form.addEventListener('submit', (e) => { window.sent++; e.preventDefault() }); document.querySelector('textarea').value = 'x'; 0") }
  await load('?instance=' + 'g'.repeat(64))
  await arm()
  check('mouse: the pointer is fine', await js("matchMedia('(pointer: fine)').matches"))
  await pressEnter()
  check('mouse: Enter sends', (await js('window.sent')) === 1)
  await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true })
  await load('?instance=' + 'g'.repeat(64))
  await arm()
  check('touch: the pointer is coarse', await js("matchMedia('(pointer: coarse)').matches"))
  await pressEnter()
  check('touch: Enter does not send', (await js('window.sent')) === 0)
  console.log(ok ? 'CHAT PASS' : 'CHAT FAIL')
  app.exit(ok ? 0 : 1)
}).catch((err) => { console.error(err); app.exit(1) })
