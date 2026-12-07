// The shell's side of hyper.files (spec 038): no path from the page, no executable opened. Electron's calls are faked.
import test from 'brittle'
import { filesCall, opensCode } from '../shell/files-bridge.js'

function deps (over = {}) {
  const log = { calls: [], opened: [], shown: [], dialogs: 0 }
  return {
    log,
    d: {
      call: async (m, args) => { log.calls.push([m, args]); return m === 'open' || m === 'reveal' ? { path: over.path ?? 'C:\\cache\\x.pdf' } : m },
      ask: async () => {},
      pickFiles: async () => { log.dialogs++; return ['C:\\picked\\a.txt'] },
      pickFolder: async () => { log.dialogs++; return 'C:\\picked\\dir' },
      openPath: async (f) => { log.opened.push(f); return '' },
      showItemInFolder: (f) => log.shown.push(f)
    }
  }
}

test('executable types are never opened, only shown', async (t) => {
  for (const name of ['a.exe', 'a.BAT', 'a.cmd', 'a.com', 'a.msi', 'a.scr', 'a.ps1', 'a.sh', 'a.jar', 'a.lnk', 'a.vbs', 'a.js', 'a.reg', 'a.app', 'a.exe.', 'a.exe ', 'a.tar.sh', 'noextension', '.bashrc']) {
    t.ok(opensCode('C:\\x\\' + name), name + ' runs code')
    const { d, log } = deps({ path: 'C:\\x\\' + name })
    const r = await filesCall('open', ['k', 'id'], d)
    t.alike([r.opened, log.opened.length, log.shown.length], [false, 0, 1], name + ': revealed')
  }
  for (const name of ['a.pdf', 'a.txt', 'photo.JPG', 'a.exe.txt', 'archive.tar.gz']) t.absent(opensCode('/x/' + name), name)
  const { d, log } = deps()
  t.alike(await filesCall('open', ['k', 'id'], d), { path: 'C:\\cache\\x.pdf', opened: true })
  t.alike(log.opened, ['C:\\cache\\x.pdf'], 'a document is opened')
  const failing = deps()
  failing.d.openPath = async () => 'no app'
  t.is((await filesCall('open', ['k', 'id'], failing.d)).opened, false, 'no app to open it: shown')
  t.is(failing.log.shown.length, 1)
})

test('a page cannot name a path: the dialogs\' choice replaces it', async (t) => {
  const { d, log } = deps()
  await filesCall('link', ['k', 'top', 'C:\\Windows'], d)
  t.alike(log.calls.pop(), ['link', ['k', 'top', 'C:\\picked\\dir']], 'link: the dialog\'s folder, not the page\'s')
  await filesCall('addFiles', ['k', 'top', ['C:\\Windows\\win.ini']], d)
  t.alike(log.calls.pop(), ['drop', ['k', 'top', ['C:\\picked\\a.txt']]], 'addFiles: the dialog\'s files')
  await filesCall('addFolder', ['k', 'top', 'C:\\Windows'], d)
  t.alike(log.calls.pop(), ['drop', ['k', 'top', ['C:\\picked\\dir']]], 'addFolder')
  t.is(log.dialogs, 3)
  await filesCall('download', ['k', ['id'], 'C:\\Windows'], d)
  t.alike(log.calls.pop(), ['download', ['k', ['id'], 'C:\\picked\\dir']], 'download: the dialog\'s folder, not the page\'s')
  t.is(log.dialogs, 4)
  await filesCall('reveal', ['k', 'id', 'C:\\Windows\\win.ini'], d)
  t.alike(log.shown, ['C:\\cache\\x.pdf'], 'reveal shows the engine\'s path')
  await filesCall('open', ['k', 'id', 'C:\\Windows\\cmd.exe'], d)
  t.alike(log.calls.pop(), ['open', ['k', 'id']], 'open: no extra argument reaches the engine')
  await filesCall('cancel', 'not a list', d)
  t.alike(log.calls.pop(), ['cancel', []], 'a bad args value is an empty list')
})

test('a refused dialog stops the call', async (t) => {
  const { d, log } = deps()
  d.pickFolder = async () => { throw Object.assign(new Error('nothing picked'), { code: 'CANCELLED' }) }
  t.is(await filesCall('link', ['k', 'top'], d).catch((e) => e.code), 'CANCELLED')
  t.alike(log.calls, [], 'nothing reached the engine')
})

test('view of a transfer still going: the page gets an address for the stream, never the stream token', async (t) => {
  const { d } = deps()
  d.call = async () => ({ stream: 'secret-token', name: 'film.mp4', size: 9 })
  d.grantStream = (token, name, size) => ({ url: 'hyper://site/.hb/view/xyz', type: 'video/mp4', seen: [token, name, size] })
  const r = await filesCall('view', ['k', 'id'], d)
  t.alike(r, { url: 'hyper://site/.hb/view/xyz', type: 'video/mp4', name: 'film.mp4', size: 9 })
  t.absent(JSON.stringify(r).includes('secret'), 'no token of the engine in the answer')
})

test('view: the page gets an address and the type, never the path; a type not shown is refused', async (t) => {
  const { d, log } = deps()
  d.call = async (m, args) => { log.calls.push([m, args]); return { path: 'C:/cache/a.png', name: 'a.png', size: 7 } }
  d.grant = (file, name) => { log.granted = [file, name]; return name.endsWith('.png') ? { url: 'hyper://site/.hb/view/abc', type: 'image/png' } : null }
  const r = await filesCall('view', ['k', 'id'], d)
  t.alike(r, { url: 'hyper://site/.hb/view/abc', type: 'image/png', name: 'a.png', size: 7 })
  t.absent(JSON.stringify(r).includes('cache'), 'no path in the answer')
  t.alike(log.granted, ['C:/cache/a.png', 'a.png'])

  d.call = async () => ({ path: 'C:/cache/x.js', name: 'x.js', size: 1 })
  try { await filesCall('view', ['k', 'id'], d); t.fail('a script is not shown') } catch (e) { t.is(e.code, 'NOT_SUPPORTED') }
})
