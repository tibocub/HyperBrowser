// The Files app (sites/files, on its mock adapter) in a window at phone, tablet and desktop widths, light and
// dark: every screen draws, nothing scrolls as a whole, touch targets are 40px on a phone, no script error.
// Also the 10 000-entry folder: a window of rows, not 10 000, and how long it takes. FILES_SHOTS=<folder> saves
// a screenshot of each case. Loaded from disk through scripts/files-preview.html (the theme the shell would inject).
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const PAGE = pathToFileURL(path.join(__dirname, '..', '..', 'scripts', 'files-preview.html')).href
/** @type {Array<[string, number, number]>} */
const WIDTHS = [['phone', 375, 760], ['tablet', 768, 900], ['desktop', 1440, 900]]

app.whenReady().then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass @param {string} [why] */
  const check = (label, pass, why = '') => { console.log((pass ? 'PASS ' : 'FAIL ') + 'files   ' + label + (pass ? '' : ' ' + why)); ok = ok && pass }
  const shots = process.env.FILES_SHOTS
  if (shots) fs.mkdirSync(shots, { recursive: true })
  const w = new BrowserWindow({ width: 1440, height: 900, show: false, useContentSize: true, webPreferences: { backgroundThrottling: false } })
  /** @type {string[]} */
  let errors = []
  w.webContents.on('console-message', (_e, level, message) => { if (level >= 3) errors.push(message) })
  const js = (/** @type {string} */ code) => w.webContents.executeJavaScript(code)
  const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms))
  /** Wait until `cond` (a JS expression) holds, up to 8 s. */
  const until = async (/** @type {string} */ cond) => { for (let i = 0; i < 160; i++) { if (await js(`!!(${cond})`).catch(() => false)) return true; await wait(50) } return false }
  const open = async (/** @type {string} */ hash) => {
    await w.loadURL(PAGE + '?latency=0&t=' + Date.now() + '#' + hash)
    await js('localStorage.clear(); 0')
    await until("document.querySelector('.hb-sidebar') && !document.querySelector('.view > section:not([hidden]) .hint[role=status]')")
    await wait(150)
  }
  /** Double-click the entry called `name` in the open folder. */
  const enter = async (/** @type {string} */ name) => {
    await until(`[...document.querySelectorAll('[data-id] .title')].some((t) => t.textContent === ${JSON.stringify(name)})`)
    await js(`[...document.querySelectorAll('[data-id] .title')].find((t) => t.textContent === ${JSON.stringify(name)}).closest('[data-id]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); 0`)
    await until(`document.querySelector('.crumb[aria-current]')?.textContent === ${JSON.stringify(name)} && !document.querySelector('.sub').textContent.includes('Loading')`)
    await wait(200)
  }
  const click = (/** @type {string} */ sel) => js(`document.querySelector(${JSON.stringify(sel)}).click(); 0`)
  const shot = async (/** @type {string} */ name) => { await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'); await wait(150); if (shots) fs.writeFileSync(path.join(shots, name + '.png'), (await w.webContents.capturePage()).toPNG()) }
  /** One case: no page scroll, no error, touch targets. */
  const verify = async (/** @type {string} */ at, /** @type {number} */ width) => {
    /** @type {{ whole: boolean, small: string[], broken: boolean }} */
    const r = await js(`(() => {
      const d = document.documentElement, b = document.body
      const small = [...document.querySelectorAll('button, input, select, textarea, [role=option]')].filter((e) => e.offsetParent && !e.closest('[hidden]') && !e.closest('.hb-avatars') && e.getBoundingClientRect().height < 40).map((e) => (e.className || e.tagName) + ':' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 14))
      return { whole: d.scrollWidth <= innerWidth && d.scrollHeight <= innerHeight && b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight, small, broken: !document.querySelector('.hb-sidebar') }
    })()`)
    check(`${at}: the page never scrolls as a whole`, r.whole)
    check(`${at}: it drew`, !r.broken)
    if (width < 700) check(`${at}: touch targets are 40px`, r.small.length === 0, r.small.slice(0, 6).join(' | '))
  }

  for (const theme of /** @type {const} */ (['light', 'dark'])) {
    nativeTheme.themeSource = theme
    for (const [name, width, height] of WIDTHS) {
      w.setContentSize(width, height)
      const at = (/** @type {string} */ what) => `${what}, ${name}, ${theme}`
      /** @param {string} what @param {string} hash @param {() => Promise<void>} [then] */
      const screen = async (what, hash, then) => {
        errors = []
        await open(hash)
        if (then) await then()
        await verify(at(what), width)
        check(at(what) + ': no script error', errors.length === 0, errors[0])
        await shot(`${what.replace(/\W+/g, '-')}-${name}-${theme}`)
      }
      await screen('home', 'home')
      await screen('files', 'files/studio', async () => { await enter('Projects'); await enter('Aurora') })
      await screen('files grid', 'files/studio', async () => { await enter('Projects'); await enter('Aurora'); await click('[aria-label="Grid view"]'); await wait(200) })
      await screen('files read-only', 'files/family')
      await screen('files empty', 'files/scratch')
      await screen('files offline', 'files/old')
      await screen('bin', 'bin/studio')
      await screen('settings', 'settings/studio')
      await screen('menu', 'files/studio', async () => { await enter('Projects'); await enter('Aurora'); await click('[data-id] .more'); await wait(200) })
      await screen('invite', 'files/studio', async () => { await click('.f-actions button:first-child'); await wait(200) })
      // type to filter, arrows and Enter send the invitation into that conversation
      await screen('invite sent', 'files/studio', async () => {
        await click('.f-actions button:first-child'); await wait(200)
        await js("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Make an invite code').click()")
        await until("!document.querySelector('.sendto input').disabled")
        await js("const i = document.querySelector('.sendto input'); i.focus(); i.value = 'cl'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))")
        check('invite sent: the conversation is told', await until("document.querySelector('.sendto [role=status]').textContent.includes('Sent to Climbing group')"))
      })
      await screen('help', 'home', async () => { await click('.sidefoot .navitem:last-child'); await wait(200) })
      await screen('activity', 'home', async () => { await wait(600); await click('.bell'); await wait(200) })
      if (width < 1100) {
        await screen('people', 'files/studio', async () => { await click(width < 700 ? '.hb-nav button:last-child' : '.only-medium'); await wait(200) })
        if (width < 700) await screen('drawer', 'files/studio', async () => { await click('.only-narrow'); await wait(200) })
      }
      if (width === 1440) {
        errors = []
        // every place is a history entry: the shell's Back and Forward walk them; a reload restores the place from the address
        await open('files/studio')
        await enter('Projects'); await enter('Aurora')
        const crumb = "document.querySelector('.crumb[aria-current]')?.textContent"
        await js('history.back(); 0')
        check(at('history: Back shows the folder before'), await until(`${crumb} === 'Projects'`))
        await js('history.forward(); 0')
        check(at('history: Forward shows it again'), await until(`${crumb} === 'Aurora'`))
        check(at('history: no button of its own'), await js("!document.querySelector('[aria-label^=Back], [aria-label^=Forward]')"))
        // the footer holds the actions of the selection and keeps its height; the list does not move
        const box = "(() => { const f = document.querySelector('.footnote').getBoundingClientRect(), l = document.querySelector('.scroller').getBoundingClientRect(); return [f.height, f.top, l.top, l.height].join() })()"
        const before = await js(box)
        await click('[data-id]'); await wait(150)
        check(at('footer: the actions replace the note, the layout stays'), (await js(box)) === before && await js("document.querySelector('.footnote').textContent.includes('selected') && !document.querySelector('.selbar')"), before + ' vs ' + await js(box))
        // the space menu is as wide as its button and starts where it starts
        await click('.switcher'); await wait(150)
        const fit = await js("(() => { const m = document.querySelector('.hb-menu').getBoundingClientRect(), b = document.querySelector('.switcher').getBoundingClientRect(); return [m.left - b.left, m.width - b.width].map(Math.round).join() })()")
        check(at('space menu: same left edge and width as its button'), fit === '0,0', fit)
        // a file nobody holds online is muted, in a colour of the theme, and says so
        await open('files/studio')
        await enter('Projects'); await enter('Aurora')
        const dim = await js("(() => { const r = document.querySelector('.hb-dim'); return !!r && getComputedStyle(r).color !== getComputedStyle(document.querySelector('.crumb')).color && r.textContent.includes('Unavailable') })()")
        check(at('unavailable: the entry is muted and keeps its status'), dim)
        check(at('history, footer, menu: no script error'), errors.length === 0, errors[0])
      }
      if (theme === 'light') {
        errors = []
        await open('files/archive')
        await enter('Raw')
        const t0 = Date.now()
        await until("!document.querySelector('.sub').textContent.includes('Loading')")
        const rows = await js("document.querySelectorAll('[data-id]').length")
        console.log(`PERF files.big.firstpage.${name} ${Date.now() - t0} ms`)
        console.log(`PERF files.big.rows.${name} ${rows} rows`)
        check(at('10 000 entries'), rows > 0 && rows < 80, rows + ' rows drawn')
        // an order that needs every page: all 10 000 load, still a window of rows
        const t1 = Date.now()
        await click('.th:nth-child(2)')
        const all = await until("/^10,000 items/.test(document.querySelector('.sub').textContent)")
        console.log(`PERF files.big.sortall.${name} ${Date.now() - t1} ms`)
        check(at('10 000 entries: sorted by size, all pages in'), all)
        await js("document.querySelector('.scroller').scrollTop = 123456; 0")
        await wait(300)
        check(at('10 000 entries: scrolled far, still a window'), (await js("document.querySelectorAll('[data-id]').length")) < 80)
        check(at('10 000 entries: no script error'), errors.length === 0, errors[0])
        await shot(`big-${name}-${theme}`)
      }
    }
  }
  console.log(ok ? 'FILES PASS' : 'FILES FAIL')
  app.exit(ok ? 0 : 1)
}).catch((err) => { console.error(err); app.exit(1) })
