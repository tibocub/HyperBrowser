// Deletes HyperBrowser's local data (docs/helper.md, Purge): until the open beta, a data format change means a purge,
// not a migration.
import fs from 'fs'
import os from 'os'
import path from 'path'
import process from 'process'
import { configFile, defaults, parse } from './helper-config.js'

/**
 * @typedef {{ root: string, remove: string[], keep: string[], running: string | null }} Plan
 */

/**
 * Electron's `app.getPath('userData')` for HyperBrowser (its productName), without Electron.
 * @param {string} [platform]
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [home]
 */
export function userData (platform = process.platform, env = process.env, home = os.homedir()) {
  const base = platform === 'win32'
    ? env.APPDATA || path.join(home, 'AppData', 'Roaming')
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || path.join(home, '.config')
  return path.join(base, 'HyperBrowser')
}

/**
 * What a purge deletes and keeps. A PC: everything in the app's data folder, and the CLI's engine folder (`dir`, default ~/.hyperbrowser). A helper (`helper`): everything in its
 * engine folder but its I2P key (its address is listed in shell/i2p-bootstrap.json); `all`: that key and its config too.
 * @param {{ helper?: boolean, all?: boolean, dir?: string, config?: string }} [o] dir, config: the helper's, if not the defaults
 * @returns {Plan}
 */
export function plan ({ helper = false, all = false, dir, config } = {}) {
  if (!helper) {
    const root = userData()
    // the CLI's own engine (`publish`, `open`): its identity is as local as the app's, and a format change breaks it too
    const cli = safe(dir || path.join(os.homedir(), '.hyperbrowser'))
    // shortcut: no running check for the CLI's engine (it leaves no pid file), stop `publish` first
    return { root: safe(root), remove: [...list(root), ...(fs.existsSync(cli) ? [cli] : [])], keep: [], running: appRunning(root) }
  }
  const file = config || configFile()
  /** @type {Partial<import('./helper-config.js').HelperConfig>} */
  let values = {}
  try { values = parse(fs.readFileSync(file, 'utf-8')).values } catch {}
  const root = safe(dir || values.dir || defaults().dir)
  const key = path.join(root, 'i2p-destination')
  const kept = all ? [] : [key, file]
  return {
    root,
    remove: [...list(root), ...(all ? [file] : [])].filter((f) => !kept.includes(f) && fs.existsSync(f)),
    keep: kept.filter((f) => fs.existsSync(f)),
    running: pidRunning(path.join(root, 'helper.pid')) ? `the helper is running (${path.join(root, 'helper.pid')}): stop it first` : null
  }
}

/**
 * Prints the plan; deletes it only with `yes`, and never while HyperBrowser or the helper runs.
 * @param {Plan} p
 * @param {{ yes?: boolean, log?: (line: string) => void }} [o]
 * @returns {boolean} false: refused
 */
export function purge (p, { yes = false, log = console.log } = {}) {
  log(`HyperBrowser's data in ${p.root}`)
  for (const f of p.remove) log(`delete: ${f}`)
  for (const f of p.keep) log(`keep:   ${f}`)
  if (!p.remove.length) { log('nothing to delete'); return true }
  if (p.running) log(`${yes ? 'refused' : 'note'}: ${p.running}`)
  if (!yes) { log('nothing deleted: add --yes to delete these'); return true }
  if (p.running) return false // deleting under a running engine breaks its RocksDB
  for (const f of p.remove) fs.rmSync(f, { recursive: true, force: true, maxRetries: 3 })
  log(`deleted ${p.remove.length}`)
  return true
}

/** @param {string} dir */
function list (dir) {
  try { return fs.readdirSync(dir).map((n) => path.join(dir, n)) } catch { return [] }
}

// A helper's dir comes from a config file: never empty a home folder or a disk.
/** @param {string} dir */
function safe (dir) {
  const d = path.resolve(dir)
  if (d === path.resolve(os.homedir()) || path.dirname(d) === d) throw Object.assign(new Error(`not a data folder: ${d}`), { code: 'INVALID_PARAMS' })
  return d
}

// Electron's single-instance lock rather than RocksDB's LOCK: on Linux and macOS that one is an fcntl lock Node can't
// test, and every running app holds this one. Windows keeps `lockfile` open with no sharing and deletes it when the
// app ends, a crash included; elsewhere `SingletonLock` is a link to `<host>-<pid>`.
/** @param {string} root */
function appRunning (root) {
  const running = 'HyperBrowser is running: quit it first'
  if (process.platform === 'win32') {
    const f = path.join(root, 'lockfile')
    if (!fs.existsSync(f)) return null
    try { fs.closeSync(fs.openSync(f, 'r+')); return null } catch { return running }
  }
  let target
  try { target = fs.readlinkSync(path.join(root, 'SingletonLock')) } catch { return null }
  return alive(Number(target.split('-').pop())) ? running : null
}

/** @param {string} file */
function pidRunning (file) {
  try { return alive(Number(fs.readFileSync(file, 'utf-8'))) } catch { return false }
}

/** @param {number} pid */
function alive (pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM' }
}
