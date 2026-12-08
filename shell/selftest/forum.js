// The forum (sites/forum) at phone sizes, in the real shell: one pane at a time, no sideways scroll, a visible pane
// wide enough to read, 44 px tap targets, and Back (the shell's and the app's own) stepping through the panes.
import fs from 'fs'
import path from 'path'

/** @typedef {{ site: string, name: string, pass: boolean }} Check */

const SIZES = /** @type {const} */ ([[360, 740], [412, 915], [740, 360]])

/**
 * @param {{ root: string, tmp: string, win: import('electron').BaseWindow, views: any[], out: Check[], rpc: { request: (m: string, p: object) => Promise<any> },
 *   openSite: (key: string, query?: string) => Promise<any>, waitFor: (f: () => Promise<unknown>, ms?: number) => Promise<boolean>, wait: (ms: number) => Promise<unknown> }} ctx
 */
export async function checkForum ({ root, tmp, win, views, out, rpc, openSite, waitFor, wait }) {
  /** @param {string} name @param {unknown} ok */
  const pass = (name, ok) => out.push({ site: 'shell', name: 'forum: ' + name, pass: !!ok })
  const folder = path.join(tmp, 'forum')
  fs.cpSync(path.join(root, 'sites', 'forum'), folder, { recursive: true })
  const { key } = await rpc.request('site.publish', { folder })
  const v = await openSite(key)
  views.push(v)
  win.contentView.addChildView(v.view)
  v.view.setBounds({ x: 0, y: 0, width: 1100, height: 800 })
  /** @param {string} s */
  const run = (s) => v.webContents.executeJavaScript(s, true).catch((/** @type {Error} */ e) => { console.log('forum script failed:', s.slice(0, 160)); throw e })
  await waitFor(() => run("!!document.querySelector('.window')"), 30000)
  const instance = await run("window.hyper.instances.create('Phone forum').then((i) => i.key, (e) => 'ERR ' + e.message)")
  await run(`setTimeout(() => { location.search = '?instance=${instance}' }); 0`)
  await waitFor(() => run("!!document.querySelector('.layout')"), 30000)
  const longTitle = 'A thread whose title is a very long run of words and also a-single-unbroken-word-' + 'x'.repeat(60)
  const ids = await run(`(async () => {
    const h = window.hyper.instance(${JSON.stringify(instance)})
    const board = await h.put('board', { name: 'General', about: '', order: 0 })
    const thread = await h.put('thread', { title: ${JSON.stringify(longTitle)}, text: 'Body', board: board.id })
    return [board.id, thread.id]
  })().catch((e) => 'ERR ' + e.message)`)
  await waitFor(() => run(`!!document.querySelector('a[href="#/t/${ids[1]}"]')`), 30000)

  const go = async (/** @type {string} */ hash, /** @type {string} */ shown) => { await run(`location.hash = ${JSON.stringify(hash)}`); return waitFor(() => run(`(${PANE})() === '${shown}'`), 5000) }
  const PANE = `() => ['forums', 'boards', 'desk'].filter((n) => { const e = document.querySelector('.' + n); return e && e.offsetParent }).join()`
  const back = async (/** @type {string} */ shown) => { await run('history.back()'); return waitFor(() => run(`(${PANE})() === '${shown}'`), 5000) }

  for (const [width, height] of SIZES) {
    const at = `${width}x${height}`
    v.view.setBounds({ x: 0, y: 0, width, height })
    await wait(300)
    await go('#/forums', 'forums')
    const forumsSeen = await run(`(() => { const e = document.querySelector('.forums'); return [e.getBoundingClientRect().width >= 240, [...e.querySelectorAll('.forum, .menu summary')].every((x) => x.getBoundingClientRect().height >= 43.5)].join() })()`)
    pass(`${at}: the forums pane is alone, wide enough, its rows and menus 44 px`, forumsSeen === 'true,true')
    await go('#/boards', 'boards')
    pass(`${at}: the boards pane is alone, wide enough, its rows and Back 44 px`, await run(`(() => { const e = document.querySelector('.boards'); return e.getBoundingClientRect().width >= 240 && [...e.querySelectorAll('.board, .back')].every((x) => x.getBoundingClientRect().height >= 43.5) })()`))
    await go('#/b/' + ids[0], 'desk')
    const threads = await run(`(() => { const t = document.querySelector('.threads').getBoundingClientRect(), d = document.documentElement
      const small = [...document.querySelectorAll('.bar a, .ttl')].filter((x) => x.getBoundingClientRect().height < 43.5).map((x) => x.textContent)
      return { wide: t.width >= 240, noSide: d.scrollWidth <= innerWidth, small, title: document.querySelector('.ttl').getBoundingClientRect().width } })()`)
    pass(`${at}: the threads pane is at least 240 px, nothing scrolls sideways, the title and bar links are 44 px (${threads.small})`, threads.wide && threads.noSide && !threads.small.length)
    pass(`${at}: a long title wraps inside the pane`, threads.title <= width)
    await go('#/t/' + ids[1], 'desk')
    await waitFor(() => run("!!document.querySelector('.thread')"))
    pass(`${at}: a thread fits too`, await run(`(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.thread').getBoundingClientRect().width >= 240)()`))
    // the app's own Back goes up one pane, the shell's Back goes where you were
    await run("document.querySelector('.bar .back').click()")
    pass(`${at}: Back from a thread shows its board`, await waitFor(() => run(`location.hash === '#/b/${ids[0]}' && (${PANE})() === 'desk'`), 5000))
    await waitFor(() => run("document.querySelector('.bar .back')?.getAttribute('href') === '#/boards'")) // drawn after the route changes
    await run("document.querySelector('.bar .back').click()")
    pass(`${at}: Back from the board shows the boards`, await waitFor(() => run(`(${PANE})() === 'boards'`), 5000))
    await run("document.querySelector('.boards .back').click()")
    pass(`${at}: Back from the boards shows the forums`, await waitFor(() => run(`(${PANE})() === 'forums'`), 5000))
    await go('#/b/' + ids[0], 'desk')
    await go('#/t/' + ids[1], 'desk')
    await back('desk')
    pass(`${at}: the shell's Back steps from the thread to the board`, await run(`location.hash === '#/b/${ids[0]}'`))
    pass(`${at}: and again to where it came from`, await back('forums'))
  }
  // wide: the three columns as before
  v.view.setBounds({ x: 0, y: 0, width: 1100, height: 800 })
  await wait(300)
  await go('#/b/' + ids[0], 'forums,boards,desk')
  pass('1100px: forums, boards and threads side by side, no Back link', await run("!document.querySelector('.back') || getComputedStyle(document.querySelector('.back')).display === 'none'"))

  // access modes: a public forum, its settings in Members, set to apply, at each size
  const open = await run("window.hyper.instances.create('Open forum', { public: true }).then((i) => i.key, (e) => 'ERR ' + e.message)")
  await run(`setTimeout(() => { location.href = '?instance=${open}#/members' }); 0`)
  await waitFor(() => run("!!document.querySelector('[aria-label=\"Access to this forum\"]')"), 30000)
  pass('a public forum shows its link and cannot go back to private', await run(`(() => document.querySelector('#public-link')?.value.startsWith('hg:') && document.querySelector('input[name=access-mode]').disabled)()`))
  await run("document.querySelectorAll('input[name=access-mode]')[1].click()")
  await run("document.querySelector('[aria-label=\"Access to this forum\"]').parentElement.querySelector('button.btn').click()")
  pass('set to "apply": the queue appears for its owner', await waitFor(() => run("document.body.textContent.includes('Applications (0)')"), 10000))
  for (const [width, height] of SIZES) {
    v.view.setBounds({ x: 0, y: 0, width, height })
    await wait(300)
    const m = await run(`(() => { const d = document.documentElement
      const small = [...document.querySelectorAll('.invite input, .invite button, .invite select')].filter((x) => x.getBoundingClientRect().height < 43.5).length
      return { noSide: d.scrollWidth <= innerWidth, small } })()`)
    pass(`${width}x${height}: the access settings fit, nothing scrolls sideways, taps are 44 px (${m.small} small)`, m.noSide && !m.small)
  }
  v.view.setBounds({ x: 0, y: 0, width: 1100, height: 800 })
  await run("setTimeout(() => { location.href = location.pathname }); 0")
  await waitFor(() => run("document.body.textContent.includes('public to read, apply to write')"), 15000)
  pass('the start page says the mode of each forum', await run("document.body.textContent.includes('public to read, apply to write') && document.body.textContent.includes('owner · private')"))
}
