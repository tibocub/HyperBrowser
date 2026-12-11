// The web's showDirectoryPicker for a page whose browser has none (Android's WebView): the same handles Chromium gives, run
// by the shell (shell/dirs.js). The page's code is the same on every platform. A handle is plain data ({ kind, name, $hs })
// so IndexedDB keeps it; reading it back from there makes it a handle again.
/** @param {any} win the window @param {(msg: object) => Promise<{ result?: any, error?: { code: string, message: string } }>} invoke */
module.exports = function installDirs (win, invoke) {
  const CHUNK = 512 * 1024 // a write's piece, over the bridge
  const FETCH = 4 * 1024 * 1024 // a read's, over the shell's address

  const call = async (/** @type {object} */ msg) => {
    const r = await invoke(msg)
    if (r.error) throw new win.DOMException(r.error.message, r.error.code)
    return r.result
  }
  const bad = (/** @type {string} */ name, /** @type {string} */ message) => new win.DOMException(message, name)
  const named = (/** @type {string} */ n) => { if (typeof n !== 'string' || !n || n === '.' || n === '..' || /[/\\]/.test(n)) throw new TypeError('Not a name: ' + n); return n }

  class Handle {
    /** @param {'file' | 'directory'} kind @param {string} name @param {string} root @param {string[]} rel */
    constructor (kind, name, root, rel) {
      this.kind = kind
      this.name = name
      this.$hs = { root, rel }
    }

    /** @param {{ mode?: string }} [o] */
    queryPermission (o) { return call({ op: 'perm', ...this.$hs, write: o?.mode === 'readwrite' }) }
    /** @param {{ mode?: string }} [o] */
    async requestPermission (o) {
      const p = await call({ op: 'perm', ...this.$hs, write: o?.mode === 'readwrite', ask: true })
      return p
    }

    /** @param {any} other */
    async isSameEntry (other) { return other?.$hs?.root === this.$hs.root && other.$hs.rel.join('/') === this.$hs.rel.join('/') }
  }

  class FileHandle extends Handle {
    /** @param {string} name @param {string} root @param {string[]} rel */
    constructor (name, root, rel) { super('file', name, root, rel) }

    async getFile () {
      const { url, size, mtime } = await call({ op: 'url', root: this.$hs.root, rel: this.$hs.rel })
      // The bytes come by address, in ranges, as blobs the browser keeps on disk: the bridge is far too slow for a WAD.
      const parts = []
      for (let at = 0; at < size;) {
        const r = await win.fetch(url, { headers: { Range: 'bytes=' + at + '-' + (Math.min(size, at + FETCH) - 1) } })
        if (r.status !== 206 && r.status !== 200) throw bad('NotReadableError', 'The file could not be read.')
        const blob = await r.blob()
        if (!blob.size) throw bad('NotReadableError', 'The file could not be read.')
        parts.push(blob)
        at += blob.size
      }
      return new win.File(parts, this.name, { lastModified: mtime })
    }

    /** @param {{ keepExistingData?: boolean }} [o] */
    async createWritable (o) {
      const { root, rel } = this.$hs
      const wid = await call({ op: 'wopen', root, rel: rel.slice(0, -1), name: this.name, keep: o?.keepExistingData === true })
      return new Writable(wid)
    }
  }

  class Writable extends win.WritableStream {
    /** @param {number} wid */
    constructor (wid) {
      /** @type {Promise<unknown>} */
      let line = Promise.resolve()
      let pos = 0
      /** @type {(fn: () => Promise<unknown>) => Promise<unknown>} */
      const queue = (fn) => (line = line.then(fn))
      /** @param {any} chunk */
      const put = async (chunk) => {
        let data = chunk
        let at = pos
        if (chunk && typeof chunk === 'object' && 'type' in chunk && !(chunk instanceof win.Blob)) {
          if (chunk.type === 'seek') { pos = chunk.position; return }
          if (chunk.type === 'truncate') { await call({ op: 'wtrunc', wid, size: chunk.size }); if (pos > chunk.size) pos = chunk.size; return }
          if (chunk.type !== 'write') throw new TypeError('Not a write command.')
          data = chunk.data
          if (typeof chunk.position === 'number') at = chunk.position
        }
        const bytes = typeof data === 'string' ? new win.TextEncoder().encode(data)
          : data instanceof win.Blob ? new Uint8Array(await data.arrayBuffer())
            : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
              : data instanceof win.ArrayBuffer ? new Uint8Array(data) : null
        if (!bytes) throw new TypeError('Not something to write.')
        for (let i = 0; i < bytes.length; i += CHUNK) await call({ op: 'wwrite', wid, pos: at + i, data: bytes.subarray(i, i + CHUNK) })
        pos = at + bytes.length
      }
      super({
        write: (/** @type {any} */ c) => queue(() => put(c)),
        close: () => queue(() => call({ op: 'wclose', wid })),
        abort: () => queue(() => call({ op: 'wabort', wid }))
      })
      this.$put = (/** @type {any} */ c) => queue(() => put(c))
    }

    /** @param {any} data */
    write (data) { return this.$put(data) }
    /** @param {number} position */
    seek (position) { return this.$put({ type: 'seek', position }) }
    /** @param {number} size */
    truncate (size) { return this.$put({ type: 'truncate', size }) }
  }

  class DirHandle extends Handle {
    /** @param {string} name @param {string} root @param {string[]} rel */
    constructor (name, root, rel) { super('directory', name, root, rel) }

    /** @param {string} name @param {'file' | 'directory'} kind */
    child (name, kind) {
      const { root, rel } = this.$hs
      return kind === 'file' ? new FileHandle(name, root, [...rel, name]) : new DirHandle(name, root, [...rel, name])
    }

    async * entries () {
      for (const e of await call({ op: 'list', ...this.$hs })) yield [e.name, this.child(e.name, e.kind)]
    }

    async * keys () { for await (const [k] of this.entries()) yield k }
    async * values () { for await (const [, v] of this.entries()) yield v }
    [Symbol.asyncIterator] () { return this.entries() }

    /** @param {string} name @param {'file' | 'directory'} kind @param {{ create?: boolean } | undefined} o */
    async get (name, kind, o) {
      named(name)
      const { root, rel } = this.$hs
      const s = await call({ op: 'stat', root, rel: [...rel, name] })
      if (s) {
        if (s.kind !== kind) throw bad('TypeMismatchError', 'It is a ' + s.kind + '.')
      } else {
        if (!o?.create) throw bad('NotFoundError', 'No such ' + kind + '.')
        await call({ op: kind === 'file' ? 'touch' : 'mkdir', root, rel, name })
      }
      return this.child(name, kind)
    }

    /** @param {string} name @param {{ create?: boolean }} [o] */
    getFileHandle (name, o) { return this.get(name, 'file', o) }
    /** @param {string} name @param {{ create?: boolean }} [o] */
    getDirectoryHandle (name, o) { return this.get(name, 'directory', o) }

    /** @param {string} name @param {{ recursive?: boolean }} [o] */
    async removeEntry (name, o) {
      await call({ op: 'remove', ...this.$hs, name: named(name), recursive: o?.recursive === true })
    }

    /** @param {any} other @returns {Promise<string[] | null>} */
    async resolve (other) {
      const a = this.$hs.rel
      const b = other?.$hs
      if (!b || b.root !== this.$hs.root || b.rel.length < a.length || a.some((n, i) => n !== b.rel[i])) return null
      return b.rel.slice(a.length)
    }
  }

  /** @param {any} v @returns {any} v, with a stored handle in it a handle again */
  function revive (v) {
    if (!v || typeof v !== 'object' || v instanceof Handle) return v
    if (v.$hs && typeof v.$hs.root === 'string' && Array.isArray(v.$hs.rel) && (v.kind === 'file' || v.kind === 'directory')) {
      return v.kind === 'file' ? new FileHandle(v.name, v.$hs.root, v.$hs.rel) : new DirHandle(v.name, v.$hs.root, v.$hs.rel)
    }
    if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) for (const k of Object.keys(v)) v[k] = revive(v[k])
    return v
  }

  // what IndexedDB gives back
  for (const [cls, prop] of [['IDBRequest', 'result'], ['IDBCursorWithValue', 'value']]) {
    const proto = win[cls]?.prototype
    const get = proto && Object.getOwnPropertyDescriptor(proto, prop)?.get
    if (!get) continue
    const seen = new WeakMap()
    Object.defineProperty(proto, prop, {
      ...Object.getOwnPropertyDescriptor(proto, prop),
      get () {
        const v = get.call(this)
        if (!v || typeof v !== 'object') return v
        if (!seen.has(this) || seen.get(this).from !== v) seen.set(this, { from: v, to: revive(v) })
        return seen.get(this).to
      }
    })
  }

  win.showDirectoryPicker = async (/** @type {{ mode?: string } | undefined} */ o) => {
    const r = await call({ op: 'pick', write: o?.mode === 'readwrite' })
    return new DirHandle(r.name, r.root, [])
  }
  return { DirHandle, FileHandle, revive }
}
