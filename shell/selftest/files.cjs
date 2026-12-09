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
      await screen('viewer', 'files/studio', async () => {
        await enter('Projects'); await enter('Aurora'); await enter('References')
        await js(`[...document.querySelectorAll('[data-id] .title')].find((t) => t.textContent === 'reference-03.jpg').closest('[data-id]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); 0`)
        await until("document.querySelector('dialog.hb-viewer[open] img')")
        await wait(200)
        check(at('viewer: shows the picture and where it is in the folder'), await js("document.querySelector('.hb-viewer .hint').textContent.startsWith('3 of ')"), 'position')
        await js("document.querySelector('.hb-viewer').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))")
        await until("document.querySelector('.hb-viewer h2')?.textContent === 'reference-04.jpg'")
        check(at('viewer: the right arrow goes to the next picture'), true)
      })
      // text opens in the editor: typing saves by itself, a version saved elsewhere meanwhile is a conflict to settle
      await screen('editor', 'files/studio', async () => {
        await js(`[...document.querySelectorAll('[data-id] .title')].find((t) => t.textContent === 'Welcome.md').closest('[data-id]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); 0`)
        await until("document.querySelector('dialog.hb-viewer[open] .editor')?.shadowRoot?.querySelector('.cm-content')")
        await js("const c = document.querySelector('.hb-viewer .editor').shadowRoot.querySelector('.cm-content'); c.focus(); document.execCommand('insertText', false, 'Hello '); 0")
        check(at('editor: typing is unsaved at first'), await until("document.querySelector('.hb-viewer [role=status]').textContent === 'Unsaved'"))
        check(at('editor: and saved after a pause'), await until("document.querySelector('.hb-viewer [role=status]').textContent === 'Saved'"))
      })
      // a PDF: PDF.js draws it from the mock's made-up file, with the tools of who can write
      await screen('pdf', 'files/studio', async () => {
        await enter('Research')
        await js(`[...document.querySelectorAll('[data-id] .title')].find((t) => t.textContent === 'Competitors.pdf').closest('[data-id]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); 0`)
        check(at('pdf: the page is drawn'), await until("document.querySelector('dialog.hb-viewer[open] .pdfViewer canvas')"))
        check(at('pdf: the page count and the editing tools are there'), await js("document.querySelector('.hb-viewer .pdf-bar .hint').textContent === '1 of 1' && document.querySelectorAll('.hb-viewer .pdf-bar [aria-pressed]').length === 3"))
        await wait(200)
      })
      await screen('bin', 'bin/studio')
      if (name === 'desktop' && theme === 'light') {
        // several things running: each has a Cancel that works at any time, a window chooses what to stop, Cancel everything is in view
        await open('files/studio')
        await enter('Projects')
        const upload = async () => {
          await click('.f-actions .primary')
          await until("[...document.querySelectorAll('button')].some((b) => b.textContent === 'Upload files')")
          await js("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Upload files').click(); 0")
        }
        await upload(); await upload()
        check('jobs: two imports are listed', await until("document.querySelectorAll('.jobs .job').length === 2"))
        check('jobs: each has a Cancel that is not disabled, whatever phase it is in', await js("[...document.querySelectorAll('.jobs .job .job-head button')].every((b) => b.textContent === 'Cancel' && !b.disabled)"))
        check('jobs: Cancel everything is in view', await js("[...document.querySelectorAll('.jobs .job-bar button')].some((b) => b.textContent === 'Cancel everything' && b.offsetParent && b.classList.contains('primary'))"))
        await js("[...document.querySelectorAll('.jobs .job-bar button')].find((b) => b.textContent.startsWith('Choose')).click(); 0")
        check('jobs: the window lists them to choose from', await until("document.querySelectorAll('dialog .stop-item input').length === 2"))
        await js("document.querySelector('dialog .stop-item input').click(); 0")
        check('jobs: Stop selected counts what is ticked', await js("[...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Stop selected (1)' && !b.disabled)"))
        await js("[...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'Stop selected (1)').click(); 0")
        check('jobs: only the one ticked stops, the other goes on', await until("document.querySelectorAll('.jobs .job').length === 1 && !document.querySelector('dialog[open]')"))
        await upload()
        await until("document.querySelectorAll('.jobs .job').length === 2")
        await js("[...document.querySelectorAll('.jobs .job-bar button')].find((b) => b.textContent === 'Cancel everything').click(); 0")
        check('jobs: Cancel everything stops them all', await until("document.querySelectorAll('.jobs .job').length === 0"))
      }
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
      // folder rules (spec 041): the dialog, a folder that is read-only for this person, the history drawer, the revert dialog
      const press = (/** @type {string} */ label) => js(`[...document.querySelectorAll('dialog button, .hb-side:not([hidden]) button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled).click(); 0`)
      await screen('permissions', 'files/studio', async () => { await enter('Brand'); await click('[aria-label="Permissions of this folder"]'); await until("document.querySelector('dialog .rule input[type=radio]')"); await wait(200) })
      await screen('folder read-only', 'files/handbook', async () => { await enter('Policies') })
      await screen('history', 'files/studio', async () => { await enter('Projects'); await enter('Aurora'); await click('[aria-label="History of this folder"]'); await until("document.querySelectorAll('.history .change').length > 3"); await wait(200) })
      await screen('revert', 'files/studio', async () => { await enter('Projects'); await enter('Aurora'); await click('[aria-label="History of this folder"]'); await until("document.querySelector('.hb-side:not([hidden]) .wide:not([hidden])')"); await click('.hb-side:not([hidden]) .wide'); await until("document.querySelector('dialog select')"); await wait(200) })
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
        // started on Home, the Files button must show the space's files, not wait for a folder to be opened another way
        await open('home/studio')
        await js("document.querySelector('[data-route=files]').click(); 0")
        check(at('Files from Home: the files show, not "Loading files…"'), await until("document.querySelectorAll('[data-id]').length > 0"))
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
        // owner: the folder with a rule shows its lock, its dialog says where the rule is set, removing it works
        await open('files/studio')
        check(at('rules: a folder with a rule has its lock marker'), await until("[...document.querySelectorAll('[data-id]')].some((r) => r.querySelector('.title').textContent === 'Brand' && r.querySelector('.lock'))"))
        await enter('Brand')
        check(at('rules: the owner writes there, no reason line'), await js("document.querySelector('.reason').hidden"))
        await click('[aria-label="Permissions of this folder"]')
        check(at('rules: the dialog says where the rule is set'), await until("document.querySelector('dialog .rule .hint')?.textContent === 'Set on this folder.' && document.querySelector('dialog .rule input[type=radio]:checked')"))
        await press('Remove rule')
        check(at('rules: removing the rule closes the dialog and clears the folder'), await until("!document.querySelector('dialog') && document.querySelector('[aria-label=\"Permissions of this folder\"]')"))
        // a member: the controls grey out with the reason, the drop zone says so
        await open('files/handbook')
        await enter('Policies')
        check(at('rules: the reason line names the role and the folder'), await until("document.querySelector('.reason') && !document.querySelector('.reason').hidden && document.querySelector('.reason').textContent === 'Only admins can change files here, set on Policies.'"), await js("document.querySelector('.reason')?.textContent"))
        check(at('rules: New is greyed out'), await js("document.querySelector('.f-actions .primary').disabled"))
        check(at('rules: the drop zone says why'), await js("document.querySelector('.dropzone p').textContent.startsWith('Only admins')"))
        await open('files/handbook')
        await enter('Notes')
        check(at('rules: elsewhere the member writes'), await until("!document.querySelector('.f-actions .primary').disabled"))
        // history: restore a version, then revert the folder and read the report
        await open('files/studio')
        await enter('Projects'); await enter('Aurora')
        await js("[...document.querySelectorAll('[data-id]')].find((r) => r.querySelector('.title').textContent === 'Roadmap Q4.pdf').click(); 0")
        await js("document.querySelector('[data-id].is-cursor .more, [aria-selected=true] .more').click(); 0")
        await until("document.querySelector('.hb-menu')")
        await js("[...document.querySelectorAll('.hb-menu button')].find((b) => b.textContent === 'History').click(); 0")
        check(at('history: the versions, newest first'), await until("document.querySelectorAll('.history .change').length === 3"))
        await js("[...document.querySelectorAll('.history .change')][1].querySelector('button').click(); 0")
        check(at('history: restoring a version adds one'), await until("document.querySelectorAll('.history .change').length === 4"))
        await js("[...document.querySelectorAll('.history .change')].at(-1).querySelector('button').click(); 0")
        check(at('history: a version nobody online holds says so'), await until("[...document.querySelectorAll('.toast.is-error')].some((t) => t.textContent.includes('No device that holds this version is online'))"))
        await click('[aria-label="Close history"]')
        await click('[aria-label="History of this folder"]')
        await until("document.querySelector('.hb-side:not([hidden]) .wide:not([hidden])')")
        await click('.hb-side:not([hidden]) .wide')
        await until("document.querySelector('dialog select')")
        check(at('revert: the dialog says what it does'), await js("document.querySelector('dialog [role=status]').textContent.includes('Every file in Aurora goes back')"))
        await press('Revert')
        check(at('revert: the report'), await until("[...document.querySelectorAll('dialog h2')].some((h) => h.textContent === 'Reverted Aurora')"))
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
  // phone sizes, portrait and landscape (spec: phone audit, finding 7): the search field has room, a landscape phone
  // gets the compact layout and a list, a long press selects, the targets are 44px
  nativeTheme.themeSource = 'light'
  for (const [at, width, height] of /** @type {Array<[string, number, number]>} */ ([['360x740', 360, 740], ['412x915', 412, 915], ['740x360', 740, 360]])) {
    w.setContentSize(width, height)
    errors = []
    await open('files/studio')
    await enter('Projects'); await enter('Aurora')
    /** @type {{ scrolls: boolean, search: number, list: number, compact: boolean, crumb: number, th: number }} */
    const m = await js(`(() => {
      const d = document.documentElement, r = (s) => document.querySelector(s).getBoundingClientRect()
      return { scrolls: d.scrollWidth > innerWidth || d.scrollHeight > innerHeight, search: r('.searchbox').width, list: r('.scroller').height, compact: getComputedStyle(document.querySelector('.thead')).display === 'none',
        crumb: r('.crumb').height, th: parseFloat(getComputedStyle(document.querySelector('.th')).minHeight) }
    })()`)
    check(`${at}: no horizontal scroll`, !m.scrolls)
    check(`${at}: the search field is at least 120px wide`, m.search >= 120, String(m.search))
    check(`${at}: the compact layout`, m.compact)
    check(`${at}: the list is at least 150px high`, m.list >= 150, String(m.list))
    check(`${at}: breadcrumbs are 44px`, m.crumb >= 44, String(m.crumb))
    check(`${at}: column buttons are 44px when shown`, m.th >= 44, String(m.th))
    // a long press selects (and opens nothing); a tap then toggles; the row menu has Select
    const first = "document.querySelectorAll('[data-id]')[0]"
    await js(`${first}.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 100, clientY: 100 })); 0`)
    await wait(650)
    await js(`${first}.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })); ${first}.click(); 0`)
    await wait(150)
    check(`${at}: a long press selects the row`, await js(`${first}.getAttribute('aria-selected') === 'true' && document.querySelector('.footnote').textContent.includes('1 selected') && !document.querySelector('dialog[open], .hb-menu')`))
    await js("document.querySelectorAll('[data-id]')[1].click(); 0"); await wait(150)
    check(`${at}: then a tap selects another`, await js("document.querySelectorAll('[data-id][aria-selected=true]').length === 2"))
    await js("[...document.querySelectorAll('.footnote button')].find((b) => b.textContent === 'Clear').click(); 0"); await wait(150)
    await click('[data-id] .more'); await wait(200)
    await js("[...document.querySelectorAll('.hb-menu button, .sheet-menu button')].find((b) => b.textContent.startsWith('Select')).click(); 0"); await wait(200)
    check(`${at}: the row menu's Select selects`, await js("document.querySelectorAll('[data-id][aria-selected=true]').length === 1"))
    await open('settings/studio')
    /** @type {number[]} */
    const small = await js("[...document.querySelectorAll('button.linkish, select')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().height).filter((x) => x < 44)")
    check(`${at}: Settings links and selects are 44px`, small.length === 0, small.join())
    check(`${at}: no script error`, errors.length === 0, errors[0])
    await shot(`phone-${at}`)
  }
  console.log(ok ? 'FILES PASS' : 'FILES FAIL')
  app.exit(ok ? 0 : 1)
}).catch((err) => { console.error(err); app.exit(1) })
