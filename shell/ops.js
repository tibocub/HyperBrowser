// What the window's own page (shell/ui) asks of the shell that is the engine's work: devices, circles, QR codes,
// sharing, and what a pasted link is for. The same on every platform; the notice about keeping copies is the
// platform's dialog, passed in. Each op returns its result or throws (the platform makes an error of it).
import { gb, joinError, inviteRows, invitedLine, storageText, totalText, checkShare } from './model.js'

/** @typedef {import('../engine/protocol.js').Rpc} Rpc */

// The engine's own, passed through as they are.
const CIRCLES = ['circles.list', 'circles.members', 'circles.invite', 'circles.rename', 'circles.setRole', 'circles.remove', 'circles.leave', 'holding.get', 'holding.set']

/** @param {string} message @param {string} code */
const fail = (message, code) => Object.assign(new Error(message), { code })

/**
 * @param {object} o
 * @param {() => Pick<Rpc, 'request'>} o.rpc
 * @param {() => { qr: boolean, circleNoticed: boolean }} o.settings the shell's settings, changed here (`circleNoticed`)
 * @param {() => void} o.save
 * @param {(message: string, detail: string, yes: string, no: string) => Promise<boolean>} o.confirm
 */
export function createOps ({ rpc, settings, save, confirm }) {
  /** @param {string} method @param {object} [params] @returns {Promise<any>} */
  const engine = (method, params) => rpc().request(method, params)

  /** A computer that keeps copies for a circle says so once. */
  async function circleNotice () {
    if (settings().circleNoticed) return true
    const h = await engine('holding.get').catch(() => ({ bytes: 1e9 }))
    const yes = await confirm('Keep copies for your circle?', `Your computer will keep copies of your circle's conversations and boards (up to ${gb(h.bytes)}), so they stay reachable while their people are offline. It can't read private ones. Holders see how many spaces each member has, their sizes, when they change, and your IP address. Members see each computer's share and how much it holds.`, 'OK', 'Not now')
    if (!yes) return false
    settings().circleNoticed = true
    save()
    return true
  }

  // A pasted link needs no question: pasting was the yes.
  /** @param {string} link @returns {Promise<{ joined: boolean, name?: string, error?: string }>} */
  async function joinPasted (link) {
    if (!(await circleNotice())) return { joined: false }
    try {
      return { joined: true, name: (await engine('circles.join', { link })).name }
    } catch (e) {
      return { joined: false, error: joinError(/** @type {any} */ (e)) }
    }
  }

  /** @type {Record<string, (a: any) => Promise<any>>} */
  const ops = {
    devices: () => engine('devices.list'),
    'devices.add': (a) => engine('devices.add', { password: a.password || undefined, qr: settings().qr }),
    'devices.answer': (a) => engine('devices.answer', { id: a.id, allow: a.allow === true }),
    'devices.remove': (a) => engine('devices.remove', { publicKey: a.publicKey, password: a.password || undefined }),
    'devices.phrase': (a) => engine('devices.phrase', { password: a.password || undefined }),
    'devices.protect': (a) => engine('devices.protect', { password: a.password }),
    // The QR code of a link made here from a kind and its payload, or of a text the engine made (a device link).
    'links.qr': async (a) => {
      if (!settings().qr) throw fail('QR codes are turned off (Configuration → Show QR codes).', 'QR_OFF')
      const link = typeof a.text === 'string' ? a.text : (await engine('links.make', { kind: a.kind, payload: a.payload, qr: true })).link
      return { link, svg: (await engine('links.qr', { text: link })).svg }
    },
    'circles.create': async (a) => (await circleNotice()) ? engine('circles.create', { name: a.name }) : null,
    'circles.invitees': async (a) => {
      const [friends, members] = await Promise.all([engine('contacts.list'), engine('circles.members', { key: a.key })])
      return inviteRows(friends, members)
    },
    // One at a time: each makes an invite in the circle.
    'circles.inviteContacts': async (a) => {
      /** @type {Array<{ name: string, error?: string }>} */
      const results = []
      for (const f of Array.isArray(a.friends) ? a.friends : []) {
        const error = await engine('contacts.inviteToCircle', { identity: f.identity, circle: a.key }).then(() => undefined, (/** @type {Error} */ err) => err.message)
        results.push({ name: String(f.name), error })
      }
      return invitedLine(results)
    },
    'circles.join': (a) => joinPasted(typeof a.link === 'string' ? a.link.trim() : ''),
    'share.check': async (a) => {
      const r = checkShare(a.text, await engine('holding.get'))
      if (r.error) throw fail(r.error, 'INVALID_PARAMS')
      return r
    },
    'circles.members': async (a) => (await engine('circles.members', a)).map((/** @type {{ share: number | null, used: number | null }} */ m) => ({ ...m, held: storageText(m) })),
    'circles.list': async (a) => (await engine('circles.list', a)).map((/** @type {{ total: number }} */ c) => ({ ...c, totalLine: totalText(c.total) }))
  }
  for (const op of CIRCLES) ops[op] ??= (a) => engine(op, a)

  /**
   * What a link pasted in the address bar is for: an address to open, a device to pair, or something done at once.
   * @param {string} text
   * @returns {Promise<{ open: string } | { pair: string } | { say: string, warn?: boolean }>}
   */
  async function link (text) {
    try {
      const l = await engine('links.parse', { text })
      if (l.kind === 'open') return l.payload.startsWith('swarmwire://') ? { say: 'This is a file link: open the Files app and add it there.' } : { open: l.payload }
      if (l.kind === 'device') return { pair: text.trim() }
      if (l.kind === 'contact') {
        await engine('contacts.add', { link: text })
        return { say: 'Contact request sent: they appear in Contacts once they accept.' }
      }
      const r = await joinPasted(text)
      return r.joined ? { say: 'You joined "' + r.name + '".' } : { say: r.error || 'This invite is not for a circle: paste it in the join form of the app it is for (forum, Files…).', warn: true }
    } catch (e) {
      return { say: /** @type {Error} */ (e).message, warn: true }
    }
  }

  return {
    has: (/** @type {string} */ op) => Object.hasOwn(ops, op),
    run: (/** @type {string} */ op, /** @type {any} */ a) => ops[op](a || {}),
    circleNotice,
    link
  }
}
