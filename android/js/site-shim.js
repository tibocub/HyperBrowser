// Electron's three modules for shell/site-preload.cjs, which runs unchanged. prepare.js puts it where PRELOAD is.
(() => {
  if (window !== window.top) return
  const waiting = new Map()
  const listeners = new Map()
  let next = 1
  const bytes = (v) => {
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      const u = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
      let s = ''
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
      return { $bytes: btoa(s) }
    }
    if (Array.isArray(v)) return v.map(bytes)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bytes(x)]))
    return v
  }
  const unbytes = (v) => {
    if (Array.isArray(v)) return v.map(unbytes)
    if (!v || typeof v !== 'object') return v
    if (typeof v.$bytes === 'string' && Object.keys(v).length === 1) return Uint8Array.from(atob(v.$bytes), (c) => c.charCodeAt(0))
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unbytes(x)]))
  }
  const port = window.__hs
  delete window.__hs
  port.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.t === 'event') return listeners.get('hyper-event')?.({}, { id: m.id, data: unbytes(m.data) })
    waiting.get(m.n)?.(m.error ? { error: m.error } : { result: unbytes(m.result) })
    waiting.delete(m.n)
  }
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => Object.defineProperty(window, name, { value: api }) },
    ipcRenderer: {
      on: (channel, fn) => listeners.set(channel, fn),
      invoke (channel, msg) {
        const n = next++
        port.postMessage(JSON.stringify({ n, channel, msg: bytes(msg) }))
        return new Promise((resolve) => waiting.set(n, resolve))
      }
    },
    webUtils: { getPathForFile () { throw new Error('not on Android yet') } }
  }
  ;((require) => {
    PRELOAD
  })(() => electron)
  DIRS
})()
