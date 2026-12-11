// A site's folder on the phone, for the page's showDirectoryPicker (shell/dirs-page.cjs): what Chromium does by itself on
// desktop. A handle is { root, rel }; nothing it names counts until the person let this site use `root` (folders.js).
import fs from 'fs'
import path from 'path'
import { holds } from './folders.js'

const MAX_READ = 1 << 20

/** @param {string} code a DOMException name @param {string} message */
const fail = (code, message) => Object.assign(new Error(message), { code })

/** The page's name for what the disk said. @param {any} err */
function named (err) {
  if (err?.code && /Error$/.test(err.code)) return err
  const code = /** @type {Record<string, string>} */ ({ ENOENT: 'NotFoundError', EEXIST: 'InvalidModificationError', ENOTEMPTY: 'InvalidModificationError', EISDIR: 'TypeMismatchError', ENOTDIR: 'TypeMismatchError' })[err?.code] || 'NotAllowedError'
  return fail(code, err?.message || 'The file could not be used.')
}

/**
 * @param {{ has (key: string, dir: string, writable: boolean): boolean, request (key: string, title: string, dir: string, writable: boolean, ask: () => Promise<boolean>): Promise<boolean> }} grants folders.js
 * @param {{ pick (): Promise<string>, ask (title: string, detail: string): Promise<boolean>, share (key: string, file: string, name: string): string | null }} person the folder dialog and the question; share: an address the page can fetch a file's bytes at, with ranges (the bridge is too slow for big files)
 */
export function createDirs (grants, { pick, ask, share }) {
  /** @type {Map<number, { key: string, fd: number, tmp: string, target: string }>} */
  const writers = new Map()
  let next = 1

  /** @param {unknown} root @param {unknown} rel @param {string[]} [more] */
  function where (root, rel, more = []) {
    if (typeof root !== 'string' || !path.isAbsolute(root) || !Array.isArray(rel)) throw fail('NotAllowedError', 'Not a folder of this site.')
    for (const n of [...rel, ...more]) if (typeof n !== 'string' || !n || n === '.' || n === '..' || /[/\\\0]/.test(n)) throw fail('TypeMismatchError', 'Not a name.')
    return path.join(root, ...rel, ...more)
  }

  /** Allowed, and not a way out of the folder through a link. @param {string} key @param {string} root @param {string} abs @param {boolean} write */
  function allow (key, root, abs, write) {
    if (!grants.has(key, root, write) || !grants.has(key, abs, write)) throw fail('NotAllowedError', 'This site may not ' + (write ? 'change' : 'read') + ' that folder.')
    let probe = abs
    while (!fs.existsSync(probe) && probe !== path.dirname(probe)) probe = path.dirname(probe)
    if (!holds(fs.realpathSync(root), fs.realpathSync(probe)) || fs.lstatSync(probe).isSymbolicLink()) throw fail('NotAllowedError', 'A link leaves the folder.')
  }

  /** @param {string} abs */
  function kindOf (abs) {
    try {
      const s = fs.lstatSync(abs)
      return s.isSymbolicLink() ? null : s
    } catch { return null }
  }

  /** @param {string} key @param {string} title @param {string} dir @param {boolean} write */
  const permit = (key, title, dir, write) => grants.request(key, title, dir, write, () => ask(`Let "${title}" ${write ? 'read and change' : 'read'} the files in "${path.basename(dir)}"?`, dir))

  /** @param {string} key @param {string} title @param {any} m the page's message */
  async function run (key, title, m) {
    const write = m.write === true
    switch (m.op) {
      case 'pick': {
        let dir
        try { dir = await pick() } catch { throw fail('AbortError', 'Nothing was picked.') }
        if (!(await permit(key, title, dir, write))) throw fail('AbortError', 'The person refused.')
        return { root: dir, name: path.basename(dir) }
      }
      case 'perm': {
        const abs = where(m.root, m.rel)
        if (grants.has(key, abs, write)) return 'granted'
        if (m.ask && path.isAbsolute(abs) && (await permit(key, title, m.root, write))) return 'granted'
        return m.ask ? 'denied' : 'prompt'
      }
      case 'list': {
        const abs = where(m.root, m.rel)
        allow(key, m.root, abs, false)
        return fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isFile() || e.isDirectory()).map((e) => ({ name: e.name, kind: e.isDirectory() ? 'directory' : 'file' }))
      }
      case 'stat': {
        const abs = where(m.root, m.rel, m.name === undefined ? [] : [m.name])
        allow(key, m.root, abs, false)
        const s = kindOf(abs)
        return s && { kind: s.isDirectory() ? 'directory' : 'file', size: s.size, mtime: Math.floor(s.mtimeMs) }
      }
      case 'url': {
        const abs = where(m.root, m.rel)
        allow(key, m.root, abs, false)
        const s = kindOf(abs)
        if (!s?.isFile()) throw fail(s ? 'TypeMismatchError' : 'NotFoundError', 'No such file.')
        const url = share(key, abs, path.basename(abs))
        if (!url) throw fail('NotAllowedError', 'Could not be shared with the page.')
        return { url, size: s.size, mtime: Math.floor(s.mtimeMs) }
      }
      case 'read': {
        const abs = where(m.root, m.rel)
        allow(key, m.root, abs, false)
        const s = kindOf(abs)
        if (!s?.isFile()) throw fail(s ? 'TypeMismatchError' : 'NotFoundError', 'No such file.')
        const fd = fs.openSync(abs, 'r')
        try {
          const buf = new Uint8Array(Math.min(MAX_READ, Math.max(0, Number(m.length) || 0)))
          return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, Number(m.offset) || 0))
        } finally { fs.closeSync(fd) }
      }
      case 'mkdir': case 'touch': {
        const abs = where(m.root, m.rel, [m.name])
        allow(key, m.root, abs, true)
        const s = kindOf(abs)
        if (m.op === 'mkdir') {
          if (s && !s.isDirectory()) throw fail('TypeMismatchError', 'A file has that name.')
          fs.mkdirSync(abs, { recursive: false })
        } else if (s) {
          if (!s.isFile()) throw fail('TypeMismatchError', 'A folder has that name.')
        } else fs.closeSync(fs.openSync(abs, 'wx'))
        return true
      }
      case 'remove': {
        const abs = where(m.root, m.rel, [m.name])
        allow(key, m.root, abs, true)
        if (abs === path.resolve(m.root)) throw fail('NotAllowedError', 'Not the folder itself.')
        const s = kindOf(abs)
        if (!s) throw fail('NotFoundError', 'No such entry.')
        if (s.isDirectory()) m.recursive ? fs.rmSync(abs, { recursive: true }) : fs.rmdirSync(abs)
        else fs.unlinkSync(abs)
        return true
      }
      case 'wopen': { // writes go to a copy, which replaces the file when it is closed, as Chromium's do
        const target = where(m.root, m.rel, [m.name])
        allow(key, m.root, target, true)
        const s = kindOf(target)
        if (s && !s.isFile()) throw fail('TypeMismatchError', 'Not a file.')
        const tmp = path.join(path.dirname(target), '.' + m.name + '.hs-' + next)
        if (m.keep && s) fs.copyFileSync(target, tmp)
        const id = next++
        writers.set(id, { key, fd: fs.openSync(tmp, m.keep && s ? 'r+' : 'w'), tmp, target })
        return id
      }
      case 'wwrite': case 'wtrunc': case 'wclose': case 'wabort': {
        const w = writers.get(m.wid)
        if (!w || w.key !== key) throw fail('InvalidStateError', 'Not open.')
        if (m.op === 'wwrite') { const d = /** @type {Uint8Array} */ (m.data); fs.writeSync(w.fd, d, 0, d.length, Number(m.pos) || 0); return true }
        if (m.op === 'wtrunc') { fs.ftruncateSync(w.fd, Number(m.size) || 0); return true }
        writers.delete(m.wid)
        fs.closeSync(w.fd)
        if (m.op === 'wclose') fs.renameSync(w.tmp, w.target)
        else fs.rmSync(w.tmp, { force: true })
        return true
      }
    }
    throw fail('NotSupportedError', 'Not a folder call.')
  }

  return async (/** @type {string} */ key, /** @type {string} */ title, /** @type {any} */ m) => {
    try { return await run(key, title, m) } catch (err) { throw named(err) }
  }
}
