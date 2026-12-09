// What the shell does for a site page's hyper.* calls, the same on every platform: the engine's answers and live
// events routed to the page that asked, the questions a call raises (identity, contacts, files, projects,
// notifications), and "the page shows this conversation" marking it read. What differs (a dialog, how an event
// reaches a page, a folder picker) is passed in, so a test runs this without Electron or a phone.
import { filesCall } from './files-bridge.js'

/**
 * @typedef {import('../engine/protocol.js').Rpc} Rpc
 * @typedef {import('../engine/manifest.js').Manifest} Manifest
 * @typedef {import('./files-bridge.js').Deps} FilesDeps
 * @typedef {Record<string, [string, string]>} Questions what a permission asks: [what it lets the site do, the detail]
 */

/** @type {Questions} */
export const QUESTIONS = {
  identity: ['use your identity', 'It will read and write in its own space as you.'],
  contacts: ['see and manage your contacts', 'It will list your friends and requests, accept or remove them, and send requests. Only Hyperscape\'s Contacts and Chat need this.'],
  files: ['see and change the files of your spaces', 'It will list your files spaces, open and add files (copies of what you pick), manage who is in them and which folders sync, and choose what this device keeps for others. Only an app like the Files app needs this.'],
  notifications: ['notify you', 'Hyperscape watches what it says (new messages, mentions) and counts it next to the address bar.'],
  projects: ['edit and publish your projects', 'It will read and change the files of your projects, publish their sites, preview them and invite co-authors. Nothing outside your projects. Only an editor like Hyperscape\'s IDE needs this.']
}

/** @param {Manifest} manifest */
export const declares = (manifest) => manifest.permissions.includes('notifications') && !!manifest.notifications?.length

/**
 * What a page's call is about, which decides the permission its refusal asks for.
 * @param {any} msg
 * @returns {'projects' | 'files' | 'contacts'}
 */
function permissionOf (msg) {
  const method = typeof msg.method === 'string' ? msg.method : ''
  const event = typeof msg.event === 'string' ? msg.event : ''
  if (method.startsWith('projects.') || event === 'projects') return 'projects'
  return method.startsWith('files.') || event.startsWith('files:') ? 'files' : 'contacts'
}

/**
 * @template {object} Tab what a page lives in: Electron's WebContents, the phone's tab record
 * @typedef {object} Options
 * @property {() => Rpc | null} rpc the open engine: an identity switch replaces it, and a question answered after one goes to the engine that asked it
 * @property {(key: string) => Manifest} manifestOf a site that is open
 * @property {(message: string, detail: string, opts: { allowByDefault: boolean }) => Promise<boolean>} confirm asks the person
 * @property {(tab: Tab, id: number, data: unknown) => void} deliver an event or a live update to the page of `tab`
 * @property {(tab: Tab) => boolean} gone the tab was closed while the engine answered
 * @property {(tab: Tab) => void} [onViewing] the page says which conversation it shows
 * @property {Partial<Questions>} [texts] questions worded for the platform
 * @property {{ asked?: (key: string) => void, marked?: (place: string) => void }} [tap] what a selftest watches
 */

/**
 * @typedef {object} Hooks
 * @property {(msg: any, params: any) => Promise<{ value: unknown } | void>} [before] may change the call's params, or answer it instead
 * @property {(msg: any, result: any) => void} [after]
 * @property {Omit<FilesDeps, 'call' | 'ask'>} [files] the platform's side of hyper.files
 */

/**
 * @template {object} Tab
 * @param {Options<Tab>} o
 */
export function createBridge ({ rpc, manifestOf, confirm, deliver, gone, onViewing, texts = {}, tap = {} }) {
  /** @type {Map<number, Tab>} an engine subscription -> the tab whose page asked for it */
  const subscribers = new Map()
  /** @type {Map<number, unknown[]>} events that arrived before their subscription was bound to a tab */
  const early = new Map()
  /** @type {WeakMap<Tab, number>} how many pages a tab has loaded */
  const pages = new WeakMap()
  /** @type {WeakMap<Tab, string | null>} the conversation a tab's page says it shows */
  const viewed = new WeakMap()
  /** @type {Map<string, Promise<void>>} */
  const asking = new Map()
  /** @type {Map<string, Promise<unknown>>} */
  const permits = new Map()

  /** @param {string} key @param {string} permission */
  function question (key, permission) {
    const [what, detail] = texts[permission] || QUESTIONS[permission]
    return confirm(`Let "${manifestOf(key).title}" ${what}?`, detail, { allowByDefault: permission === 'notifications' })
  }

  /** The identity: a site's first call as the person. @param {string} key */
  function ask (key) {
    if (!asking.has(key)) {
      tap.asked?.(key)
      const engine = /** @type {Rpc} */ (rpc())
      asking.set(key, question(key, 'identity').then(async (allow) => {
        await engine.request('site.consent', { key, allow })
        if (allow && declares(manifestOf(key))) askNotify(key)
      }).finally(() => asking.delete(key)))
    }
    return /** @type {Promise<void>} */ (asking.get(key))
  }

  /** @param {string} key @param {string} permission */
  function askPermit (key, permission = 'contacts') {
    const id = key + ' ' + permission
    if (!permits.has(id)) {
      const engine = /** @type {Rpc} */ (rpc())
      permits.set(id, question(key, permission).then((allow) => engine.request('site.permit', { key, permission, allow })).finally(() => permits.delete(id)))
    }
    return permits.get(id)
  }

  /** Nobody waits for this one. @param {string} key */
  const askNotify = (key) => /** @type {Promise<unknown>} */ (askPermit(key, 'notifications')).catch(() => {})

  // Marked read for the page's own app only (the engine checks, `scoped`).
  /** @param {Tab} tab @param {string | undefined} key the site's @param {boolean} [scoped] */
  async function readViewed (tab, key, scoped = true) {
    const place = viewed.get(tab)
    if (!place || !key) return null
    const ok = await /** @type {Rpc} */ (rpc()).request('notify.read', scoped ? { place, app: key } : { place }).then(() => true, () => false)
    if (ok) tap.marked?.(place)
    return ok ? place : null
  }

  // Events on their way land in `early` meanwhile; the engine's answer comes after them.
  /** @param {number} id */
  async function unsubscribe (id) {
    subscribers.delete(id)
    await rpc()?.request('site.off', { id }).catch(() => {})
    early.delete(id)
    return true
  }

  /** @param {Tab} tab */
  function stopAll (tab) {
    for (const [id, x] of subscribers) if (x === tab) unsubscribe(id)
    return true
  }

  /**
   * The engine's `live` and `event` messages: to the page that subscribed. False for any other event.
   * @param {string} event @param {any} d
   */
  function route (event, d) {
    if (event !== 'live' && event !== 'event') return false
    const tab = subscribers.get(d.id)
    const data = event === 'live' ? { items: d.items, complete: d.complete } : d.data
    if (!tab) early.set(d.id, [...(early.get(d.id) || []), data])
    else if (!gone(tab)) deliver(tab, d.id, data)
    return true
  }

  /**
   * One call of a page. The key, sub and instance are the shell's to decide (the engine checks them again); the rest
   * of `msg` is the page's, each field checked by the engine.
   * @param {Tab} tab
   * @param {{ key: string, sub?: string | null, instance?: string | null }} from
   * @param {any} msg
   * @param {Hooks} [hooks]
   */
  async function call (tab, { key, sub = null, instance = null }, msg, hooks = {}) {
    if (msg.op === 'page') { // a real load: a hash change runs no preload, a cancelled navigation doesn't get here
      pages.set(tab, (pages.get(tab) || 0) + 1)
      return stopAll(tab)
    }
    const page = pages.get(tab)
    if (msg.op === 'viewing') {
      if (msg.instance !== null && typeof msg.instance !== 'string') throw Object.assign(new Error('an instance key or null'), { code: 'INVALID_PARAMS' })
      viewed.set(tab, msg.instance)
      onViewing?.(tab)
      return true
    }
    if (msg.op === 'off') return subscribers.get(msg.id) === tab ? unsubscribe(msg.id) : false // only this page's own
    const method = /** @type {Record<string, string | undefined>} */ ({ call: 'site.call', live: 'site.live', on: 'site.on' })[msg.op]
    if (!method) throw Object.assign(new Error('unknown call'), { code: 'UNKNOWN_METHOD' })
    const params = { key, sub, instance, method: msg.method, args: msg.args, chain: msg.chain, opts: msg.opts, event: msg.event }
    const permission = permissionOf(msg)
    const answered = await hooks.before?.(msg, params)
    if (answered) return answered.value

    /** @param {object} p */
    const send = async (p) => {
      const engine = /** @type {Rpc} */ (rpc())
      try {
        return await engine.request(method, p)
      } catch (e) {
        const err = /** @type {{ code?: string }} */ (e)
        if (err.code !== 'NEEDS_CONSENT' && err.code !== 'NEEDS_PERMISSION') throw err
        await (err.code === 'NEEDS_CONSENT' ? ask(key) : askPermit(key, permission))
        // the identity first, then the contacts, projects or files
        return engine.request(method, p).catch(async (/** @type {{ code?: string }} */ err) => {
          if (err.code !== 'NEEDS_PERMISSION') throw err
          await askPermit(key, permission)
          return engine.request(method, p)
        })
      }
    }
    const filing = typeof msg.method === 'string' && msg.method.startsWith('files.')
    const result = msg.op === 'call' && filing && hooks.files
      ? await filesCall(msg.method.slice('files.'.length), msg.args, {
        ...hooks.files,
        call: (m, args) => send({ ...params, method: 'files.' + m, args }),
        ask: () => send({ ...params, method: 'files.cancel', args: [''] }) // a no-op that asks for the permission first
      })
      : await send(params)
    hooks.after?.(msg, result)
    if (msg.op === 'live' || msg.op === 'on') {
      if (gone(tab) || pages.get(tab) !== page) { // its page left while the engine answered: nobody else would stop it
        unsubscribe(result.id)
        return result
      }
      subscribers.set(result.id, tab)
      for (const data of early.get(result.id) || []) deliver(tab, result.id, data)
      early.delete(result.id)
    }
    return result
  }

  return { call, route, ask, askPermit, askNotify, readViewed, unsubscribe, stopAll, subscribers, early }
}
