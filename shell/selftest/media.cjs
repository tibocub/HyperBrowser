// What the viewer relies on, in the real shell: a site's page plays audio and shows a picture from addresses of its own site
// (`hyper://<site>/.hb/view/<token>`) that the shell answers from files with byte ranges, under the site's CSP and isolation;
// another site's token is not an address of this one. Run: electron shell/selftest/media.cjs
const { app, BrowserWindow, protocol } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// as shell/main.js does, before ready
const ready = import('../scheme.js').then(({ HYPER }) => protocol.registerSchemesAsPrivileged([{ scheme: 'hyper', privileges: HYPER }]))
Promise.all([ready, app.whenReady()]).then(async () => {
  let ok = true
  /** @param {string} label @param {boolean} pass @param {string} [why] */
  const check = (label, pass, why = '') => { console.log((pass ? 'PASS ' : 'FAIL ') + 'media   ' + label + (pass ? '' : ' ' + why)); ok = ok && pass }
  try {
    const { createSiteView } = await import('../views.js')
    const { createGrants, VIEW } = await import('../media.js')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-media-'))
    // a second of 8-bit silence as a WAV, and a 1x1 PNG
    const rate = 8000
    const wav = Buffer.alloc(44 + rate, 0x80)
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(rate, 40)
    fs.writeFileSync(path.join(tmp, 'tone.wav'), wav)
    fs.writeFileSync(path.join(tmp, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

    const mine = createGrants()
    const other = createGrants()
    const wavT = /** @type {{ token: string }} */ (mine.grant(path.join(tmp, 'tone.wav'), 'tone.wav'))
    const pngT = /** @type {{ token: string }} */ (mine.grant(path.join(tmp, 'dot.png'), 'dot.png'))
    const foreign = /** @type {{ token: string }} */ (other.grant(path.join(tmp, 'tone.wav'), 'tone.wav')) // another site's grant
    // a transfer still going: bytes by range from a source that answers a piece at a time and not at once
    /** @type {Array<[number, number]>} */
    const reads = []
    const source = { size: wav.length, read: async (/** @type {number} */ offset, /** @type {number} */ length) => { reads.push([offset, length]); await new Promise((r) => setTimeout(r, 5)); return wav.subarray(offset, offset + length) } }
    const streamT = /** @type {{ token: string }} */ (mine.grantSource(source, 'stream.wav'))
    /** @type {Array<[number, number]>} */
    const bigReads = []
    const big = { size: 40 * 1024 * 1024, read: async (/** @type {number} */ offset, /** @type {number} */ length) => { bigReads.push([offset, length]); await new Promise((r) => setTimeout(r, 20)); return Buffer.alloc(length) } }
    const bigT = /** @type {{ token: string }} */ (mine.grantSource(big, 'big.mp4'))
    const base = 'hyper://sitekey' + VIEW
    const html = `<!doctype html><meta charset=utf-8><body><script>
      const out = { }
      const done = (k, v) => { out[k] = v; window.__out = out }
      const a = new Audio(${JSON.stringify(base + wavT.token)})
      a.preload = 'metadata'
      a.onloadedmetadata = () => { done('duration', a.duration); a.currentTime = 0.5; a.play().then(() => done('played', true), (e) => done('played', 'error ' + e.name)) }
      a.onseeked = () => done('seeked', a.currentTime)
      a.onerror = () => done('duration', 'error ' + (a.error && a.error.code))
      const s = new Audio(${JSON.stringify(base + streamT.token)}); s.preload = 'metadata'
      s.onloadedmetadata = () => { done('streamDuration', s.duration); s.currentTime = 0.75 }
      s.onseeked = () => done('streamSeeked', s.currentTime)
      s.onerror = () => done('streamDuration', 'error ' + (s.error && s.error.code))
      const c = new AbortController()
      fetch(${JSON.stringify(base + bigT.token)}, { signal: c.signal }).then(async (r) => { const rd = r.body.getReader(); await rd.read(); c.abort(); done('aborted', r.status) }, () => done('aborted', 'error'))
      const i = new Image(); i.onload = () => done('png', i.naturalWidth); i.onerror = () => done('png', 'error'); i.src = ${JSON.stringify(base + pngT.token)}
      fetch(${JSON.stringify(base + wavT.token)}, { headers: { Range: 'bytes=0-3' } }).then(async (r) => done('range', [r.status, r.headers.get('content-range'), (await r.arrayBuffer()).byteLength]), (e) => done('range', 'error ' + e))
      fetch(${JSON.stringify(base + foreign.token)}).then((r) => done('foreign', r.status), (e) => done('foreign', 'error'))
      fetch('hyper://sitekey/.hb/view/' + '0'.repeat(32)).then((r) => done('unknown', r.status), () => done('unknown', 'error'))
    </script>`
    const win = new BrowserWindow({ show: false, width: 600, height: 400 })
    const { view } = createSiteView('sitekey', { dynamic: false, serve: async () => ({ bytes: Buffer.from(html), type: 'text/html' }), media: mine, guards: true, persist: false })
    win.contentView.addChildView(view)
    view.setBounds({ x: 0, y: 0, width: 600, height: 400 })
    /** @type {any} */
    let out = {}
    for (let i = 0; i < 100; i++) {
      out = await view.webContents.executeJavaScript('window.__out || {}').catch(() => ({}))
      if (['duration', 'seeked', 'played', 'streamDuration', 'streamSeeked', 'aborted', 'png', 'range', 'foreign', 'unknown'].every((k) => k in out)) break
      await new Promise((r) => setTimeout(r, 100))
    }
    check('audio: the page reads the file\'s metadata through its own address', typeof out.duration === 'number' && Math.abs(out.duration - 1) < 0.1, JSON.stringify(out.duration))
    check('audio: a seek is answered (a new range) and it plays', out.played === true && typeof out.seeked === 'number' && Math.abs(out.seeked - 0.5) < 0.1, JSON.stringify([out.played, out.seeked]))
    check('a transfer still going: the player reads its metadata and seeks through ranges read from the source', typeof out.streamDuration === 'number' && Math.abs(out.streamDuration - 1) < 0.1 && typeof out.streamSeeked === 'number' && Math.abs(out.streamSeeked - 0.75) < 0.1, JSON.stringify([out.streamDuration, out.streamSeeked]))
    await new Promise((r) => setTimeout(r, 600))
    const after = bigReads.length
    await new Promise((r) => setTimeout(r, 600))
    check('a request the player gives up (a seek) stops the reads: a 40 MiB range read ' + after + ' pieces, not 160', out.aborted === 200 && after < 20 && bigReads.length === after, JSON.stringify([out.aborted, after, bigReads.length]))
    check('picture: it shows', out.png === 1, JSON.stringify(out.png))
    check('a range request is answered 206 with the bytes asked for', Array.isArray(out.range) && out.range[0] === 206 && out.range[1] === 'bytes 0-3/' + wav.length && out.range[2] === 4, JSON.stringify(out.range))
    check('another site\'s token is nothing here', out.foreign === 404, JSON.stringify(out.foreign))
    check('an unknown token is nothing', out.unknown === 404, JSON.stringify(out.unknown))
    fs.rmSync(tmp, { recursive: true, force: true })
  } catch (err) {
    check('ran', false, String(err && /** @type {Error} */ (err).stack))
  }
  console.log(ok ? 'MEDIA PASS' : 'MEDIA FAIL')
  app.exit(ok ? 0 : 1)
})
