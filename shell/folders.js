// The folders a person let sites read or change (the web's File System Access): one file per identity.
// Remembered here because Chromium can't ask again by itself: unlisted is refused.
import fs from 'fs'
import path from 'path'

const REFUSED_MS = 2000 // one pick asks to write, then to read: one question

/** @param {string} parent @param {string} child both absolute */
export const holds = (parent, child) => {
  const r = path.relative(parent, child)
  return r === '' || (r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r))
}

/**
 * @typedef {{ title: string, dirs: Record<string, boolean> }} Site dirs: folder -> may change it too
 * @param {string} file
 * @param {string[]} own the app's own folders (identities' keys are in them): never granted, nor what holds them
 */
export function folders (file, own) {
  /** @type {Map<string, Site>} */
  const sites = new Map()
  try {
    for (const [key, s] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf-8')))) {
      const dirs = Object.entries(/** @type {Site} */ (s)?.dirs || {}).filter(([d, w]) => path.isAbsolute(d) && typeof w === 'boolean')
      if (dirs.length) sites.set(key, { title: String(/** @type {Site} */ (s).title), dirs: Object.fromEntries(dirs) })
    }
  } catch {} // none yet, or unreadable: nothing is granted
  /** @type {Map<string, Promise<boolean>>} */
  const asking = new Map()

  function save () {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(sites), null, 2))
    fs.renameSync(file + '.tmp', file)
  }

  /** @param {string} dir */
  const mine = (dir) => own.some((o) => holds(o, dir) || holds(dir, o))

  /** @param {string} key @param {string} dir @param {boolean} writable */
  function has (key, dir, writable) {
    if (!path.isAbsolute(dir) || mine(dir)) return false
    return Object.entries(sites.get(key)?.dirs || {}).some(([d, w]) => (w || !writable) && holds(d, dir))
  }

  return {
    has,
    /**
     * @param {string} key @param {string} title @param {string} dir @param {boolean} writable
     * @param {() => Promise<boolean>} ask the person
     */
    request (key, title, dir, writable, ask) {
      if (has(key, dir, writable)) return Promise.resolve(true)
      if (!path.isAbsolute(dir) || mine(dir)) return Promise.resolve(false)
      const id = key + '\n' + dir
      let answer = asking.get(id)
      if (!answer) {
        answer = ask().then((yes) => {
          if (yes) {
            const s = sites.get(key) || { title, dirs: {} }
            s.title = title
            s.dirs[dir] = writable || !!s.dirs[dir]
            sites.set(key, s)
            save()
            asking.delete(id)
          } else setTimeout(() => asking.delete(id), REFUSED_MS)
          return yes
        })
        asking.set(id, answer)
      }
      return answer
    },
    list: () => [...sites].flatMap(([key, s]) => Object.entries(s.dirs).map(([dir, writable]) => ({ key, title: s.title, dir, writable }))),
    /** @param {unknown} key @param {unknown} dir */
    forget (key, dir) {
      const s = sites.get(String(key))
      if (!s || !Object.hasOwn(s.dirs, String(dir))) return
      delete s.dirs[String(dir)]
      if (!Object.keys(s.dirs).length) sites.delete(String(key))
      asking.delete(key + '\n' + dir)
      save()
    }
  }
}
