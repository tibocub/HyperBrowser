// hyperscape://<kind>/<payload>[?exp=<unix seconds>]: one format for everything handed from one person or
// device to another (docs/links.md). No imports but uqr: it runs in the engine (Node and Bare) and in the tests.
import { renderSVG } from 'uqr'

export const SCHEME = 'hyperscape://'
export const KINDS = ['device', 'invite', 'contact', 'open']
/** How long a link shown as a QR code lives. */
export const QR_TTL = 2 * 60 * 1000

const KEY = /^[ybndrfg8ejkmcpqxot1uwisza345h769]{52}$/
const Z32 = /^[ybndrfg8ejkmcpqxot1uwisza345h769]{20,400}$/
const INVITE = /^hg:[^\s/?#]{8,}$/
const NAME = /^[^\s@/:]+@[^\s@/]+$/
const SWARMWIRE = /^swarmwire:\/\/[0-9a-f]{64}(\?\S*)?$/
const QR_MAX = 1200 // a link is a few hundred characters; this only bounds what a page may ask us to draw

/**
 * @typedef {'device' | 'invite' | 'contact' | 'open'} Kind
 * @typedef {{ kind: Kind, payload: string, expires: number | null }} Link payload: the device code, the `hg:` invite, a key,
 *   a name@authority or a swarmwire link; expires in ms since 1970
 */

/** @param {string} message @param {string} code */
const fail = (message, code) => Object.assign(new Error(message), { code })

/**
 * What a payload of this kind may be; the text said when it is not.
 * @type {Record<Kind, [(p: string) => boolean, string]>}
 */
const SHAPE = {
  device: [(p) => Z32.test(p), 'not a device code'],
  invite: [(p) => INVITE.test(p), 'not an invite'],
  contact: [(p) => INVITE.test(p), 'not a contact link'],
  open: [(p) => KEY.test(p) || INVITE.test(p) || NAME.test(p) || SWARMWIRE.test(p), 'nothing to open: a site key, an invite, name@authority or a swarmwire link']
}

/**
 * @param {Kind} kind
 * @param {string} payload
 * @param {{ expires?: number }} [opts] ms since 1970
 */
export function buildLink (kind, payload, { expires } = {}) {
  const shape = SHAPE[kind]
  if (!shape) throw fail('Not a kind of link: ' + kind, 'INVALID_LINK')
  if (typeof payload !== 'string' || !shape[0](payload)) throw fail('This is ' + shape[1] + '.', 'INVALID_LINK')
  const exp = expires ? '?exp=' + Math.floor(expires / 1000) : ''
  return SCHEME + kind + '/' + encodeURIComponent(payload) + exp
}

/**
 * @param {unknown} text a pasted or scanned link
 * @param {{ now?: number }} [opts]
 * @returns {Link}
 */
export function parseLink (text, { now = Date.now() } = {}) {
  const s = typeof text === 'string' ? text.trim() : ''
  if (!s.toLowerCase().startsWith(SCHEME)) throw fail('Not a Hyperscape link (it starts with hyperscape://).', 'INVALID_LINK')
  const rest = s.slice(SCHEME.length)
  const slash = rest.indexOf('/')
  const kind = /** @type {Kind} */ (slash < 0 ? rest : rest.slice(0, slash).toLowerCase())
  if (!KINDS.includes(kind)) throw fail(`This link is of a kind this version does not know ("${kind.slice(0, 20)}"): update Hyperscape, or ask for another link.`, 'UNKNOWN_KIND')
  const tail = slash < 0 ? '' : rest.slice(slash + 1)
  const q = tail.indexOf('?')
  /** @type {string} */
  let payload
  try { payload = decodeURIComponent(q < 0 ? tail : tail.slice(0, q)) } catch { throw fail('This link is damaged (copied in part?): ask for it again.', 'INVALID_LINK') }
  if (!SHAPE[kind][0](payload)) throw fail('This link is damaged: it is ' + SHAPE[kind][1] + ' (copied in part?). Ask for it again.', 'INVALID_LINK')
  let expires = null
  if (q >= 0) {
    for (const pair of tail.slice(q + 1).split('&')) {
      const [name, value] = pair.split('=')
      if (name === 'exp') {
        const seconds = Number(value)
        if (!Number.isInteger(seconds) || seconds <= 0) throw fail('This link is damaged: its time is wrong.', 'INVALID_LINK')
        expires = seconds * 1000
      }
    }
  }
  if (expires !== null && expires <= now) throw fail('This link has expired: ask for a new one.', 'LINK_EXPIRED')
  return { kind, payload, expires }
}

/**
 * The text a feature takes from a pasted value: a Hyperscape link is read and must be one of `kinds`, anything else
 * is the feature's own and returned as it came.
 * @param {unknown} text
 * @param {Kind[]} kinds
 */
export function unwrap (text, kinds) {
  if (typeof text !== 'string' || !text.trim().toLowerCase().startsWith(SCHEME)) return text
  const link = parseLink(text)
  if (!kinds.includes(link.kind)) throw fail(`This is ${link.kind === 'open' ? 'an "open"' : 'a ' + link.kind} link, not what is asked here (${kinds.join(' or ')}).`, 'WRONG_KIND')
  return link.payload
}

/**
 * The QR code of a text, as an SVG (black on white with a quiet zone, whatever the theme).
 * @param {unknown} text
 */
export function qrSvg (text) {
  if (typeof text !== 'string' || !text || text.length > QR_MAX) throw fail('Nothing to draw as a QR code.', 'INVALID_PARAMS')
  return renderSVG(text, { ecc: 'L', border: 2 })
}
