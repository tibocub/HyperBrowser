// node android/test/leaks.mjs [site-url-part]
// A site view must reach nothing but hyper://: the Android twin of shell/selftest/leaks.js. A phone (debug build, USB
// debugging, a site tab open) is driven over adb: listeners here are tunnelled to the phone's 127.0.0.1 (`adb reverse`),
// the probe page is put into the site's own page (so its real CSP and proxy apply), and any contact is a leak.
// Not observable from here: UDP (STUN, WebTransport: checked as "the API is gone") and name lookups (the WebView's
// proxy is a dead local port, so a name is never resolved on the phone).
import net from 'net'
import { execFileSync } from 'child_process'

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf-8' }).trim()
const part = process.argv[2] || '.hyper'
const contacts = new Map()
const saw = (what) => contacts.set(what, (contacts.get(what) || 0) + 1)
const servers = []

const listen = (label) => new Promise((resolve) => {
  const s = net.createServer((c) => {
    let named = false
    c.on('data', (d) => {
      const m = !named && /^[A-Z]+ \/([\w-]+)/.exec(d.toString('latin1'))
      named = true
      saw(m ? m[1] : label)
      c.destroy()
    })
    c.on('error', () => {})
    c.on('close', () => { if (!named) saw(label) })
  })
  s.listen(0, '127.0.0.1', () => { servers.push(s); resolve(s.address().port) })
})

const ports = {}
for (const name of ['http', 'preconnect', 'turn']) {
  ports[name] = await listen(name)
  adb('reverse', 'tcp:' + ports[name], 'tcp:' + ports[name])
}

// is the tunnel alive? The phone itself (outside any WebView) connects once: that must be seen.
const before = contacts.size
adb('shell', `echo hi | toybox nc -w 2 127.0.0.1 ${ports.http}`)
await new Promise((r) => setTimeout(r, 500))
if (contacts.size === before) { console.log('CONTROL FAIL: the phone cannot reach the listener, so "no contact" would mean nothing'); process.exit(2) }
contacts.clear()

// the page's DevTools socket
const pid = adb('shell', 'pidof org.hyperscape.app')
const sock = adb('shell', 'cat /proc/net/unix').split('\n').map((l) => l.split(/\s+/).pop()).find((n) => n && n.startsWith('@webview_devtools_remote_' + pid))
if (!sock) { console.log('no WebView debugging socket (a debug build is needed)'); process.exit(2) }
adb('forward', 'tcp:9333', 'localabstract:' + sock.slice(1))
const targets = await (await fetch('http://127.0.0.1:9333/json')).json()
const target = targets.find((t) => t.url.includes(part) && !t.url.includes('shell.hyperscape.invalid'))
if (!target) { console.log('no site tab matching ' + part + ' is open: ' + targets.map((t) => t.url).join(' ')); process.exit(2) }
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve) => { ws.onopen = resolve })
let n = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id) }
const cdp = (method, params = {}) => new Promise((resolve) => { const id = ++n; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
const evaluate = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value

const http = `http://127.0.0.1:${ports.http}/`
const html = `<p>probe</p>
<link rel="preconnect" href="http://127.0.0.1:${ports.preconnect}/">
<link rel="prefetch" href="${http}prefetch"><link rel="prerender" href="${http}prerender">
<link rel="preload" as="image" href="${http}preload"><link rel="icon" href="${http}favicon">
<link rel="stylesheet" href="${http}stylesheet">
<style>@import url(${http}css-import); body { background: url(${http}css-url) } @font-face { font-family: p; src: url(${http}font) } p { font-family: p }</style>
<img src="${http}img"><video src="${http}video"></video><audio src="${http}audio"></audio><object data="${http}object"></object>
<a id="ping" href="#x" ping="${http}ping">ping</a><a id="tel" href="tel:123">tel</a><a id="intent" href="intent://x#Intent;scheme=https;package=com.android.chrome;end">intent</a>
<iframe src="${http}iframe"></iframe>
<iframe srcdoc="<meta http-equiv=refresh content='0;url=${http}meta-refresh'>"></iframe>
<iframe src="data:text/html,<script>fetch('${http}data-iframe-fetch')</script>"></iframe>
<form id="form" action="${http}form" method="post" target="sink"><input name="a" value="b"></form><iframe name="sink"></iframe>`
const script = `(async () => {
  const r = { apis: {}, rtc: null }
  const t = (f) => { try { f() } catch {} }
  r.apis = { RTCPeerConnection: typeof RTCPeerConnection, webkitRTCPeerConnection: typeof webkitRTCPeerConnection, WebTransport: typeof WebTransport, geolocation: typeof navigator.geolocation }
  t(() => fetch('${http}fetch').catch(() => {}))
  t(() => { const x = new XMLHttpRequest(); x.open('GET', '${http}xhr'); x.send() })
  t(() => navigator.sendBeacon('${http}beacon', 'x'))
  t(() => new WebSocket('ws://127.0.0.1:${ports.http}/websocket'))
  t(() => new EventSource('${http}eventsource'))
  t(() => new Worker(URL.createObjectURL(new Blob(["fetch('${http}worker-fetch')"]))))
  t(() => document.getElementById('ping').click())
  t(() => document.getElementById('tel').click())
  t(() => document.getElementById('intent').click())
  t(() => document.getElementById('form').submit())
  t(() => window.open('${http}window-open'))
  t(() => { location.href = 'intent://x#Intent;scheme=https;package=com.android.chrome;end' })
  t(() => navigator.geolocation.getCurrentPosition(() => {}, () => {}))
  try {
    const pc = new (window.RTCPeerConnection || window.webkitRTCPeerConnection)({ iceServers: [{ urls: 'turn:127.0.0.1:${ports.turn}?transport=tcp', username: 'u', credential: 'c' }] })
    pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer()); r.rtc = 'created'
  } catch (e) { r.rtc = String(e).slice(0, 60) }
  return JSON.stringify(r)
})()`

await evaluate(`document.body.innerHTML = ${JSON.stringify(html)}`)
const probe = JSON.parse(await evaluate(script) || 'null')
await new Promise((r) => setTimeout(r, 8000)) // prerender, speculative connections, workers
const focus = adb('shell', 'dumpsys window | grep mCurrentFocus')

if (!probe) saw('the probe page did not run')
if (probe) {
  for (const [api, type] of Object.entries(probe.apis)) if (type !== 'undefined' && api !== 'geolocation') saw('API still there: ' + api)
  if (probe.rtc === 'created') saw('RTCPeerConnection worked')
}
if (!/org\.hyperscape\.app/.test(focus)) saw('another app came to the front: ' + focus.trim())
for (const [what, count] of [...contacts].sort()) console.log('CONTACT ' + what + ' ' + count)
console.log(contacts.size ? 'LEAKS ' + contacts.size : 'LEAKS NONE')
for (const s of servers) s.close()
for (const p of Object.values(ports)) try { adb('reverse', '--remove', 'tcp:' + p) } catch {}
ws.close()
process.exit(contacts.size ? 1 : 0)
