// Chromium's own folder handles, for the same suite the phone's are held to: an OPFS folder in a page.
const { app, BrowserWindow } = require('electron')
const http = require('http')
const fs = require('fs')
const path = require('path')

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>t</title>') })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  await win.loadURL('http://127.0.0.1:' + server.address().port + '/')
  const src = fs.readFileSync(path.join(__dirname, 'dirs-suite.js'), 'utf-8').replace('export async function suite', 'async function suite')
  const out = await win.webContents.executeJavaScript(`(async () => {
    ${src}
    const results = []
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('suite-' + Date.now(), { create: true })
    try { await suite(root, (ok, what) => results.push([!!ok, what])) } catch (e) { results.push([false, 'threw ' + e.name + ': ' + e.message]) }
    return results
  })()`)
  for (const [ok, what] of out) console.log((ok ? 'PASS ' : 'FAIL ') + what)
  console.log('DONE ' + out.length)
  server.close()
  app.exit(out.every(([ok]) => ok) ? 0 : 1)
})
