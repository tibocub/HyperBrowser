// Messages between the editors of a file (a live room: 16 KB at most each): a type byte and a payload, a big payload cut into
// parts and put together again. Plain bytes only, so the same file runs in the page and in the tests on Node and Bare.

/** What a message says. */
export const KIND = { ASK: 0, STATE: 1, AWARE: 2, SAVED: 3, UPDATE: 4 }
/** The most a message carries, with room for its header under the room's 16 KB. */
export const PART = 12000
const MORE = 0x80 // in the type byte: this is one part of several
const KEEP_MS = 30000 // a half-sent message is forgotten after this
const PARTS_MAX = 2048 // a message of 24 MB at most: far over what an edited file can be

/**
 * @param {number} kind a KIND
 * @param {Uint8Array} payload
 * @param {number} id tells the parts of one message from another's
 * @returns {Uint8Array[]} what to send, in order
 */
export function cut (kind, payload, id) {
  if (payload.length <= PART) return [whole(kind, payload)]
  const total = Math.ceil(payload.length / PART)
  return Array.from({ length: total }, (_, i) => {
    const part = payload.subarray(i * PART, (i + 1) * PART)
    const m = new Uint8Array(7 + part.length)
    m[0] = kind | MORE
    m[1] = (id >>> 8) & 255; m[2] = id & 255 // the header: kind, message id, part index, part count (two bytes each)
    m[3] = (i >>> 8) & 255; m[4] = i & 255
    m[5] = (total >>> 8) & 255; m[6] = total & 255
    m.set(part, 7)
    return m
  })
}

/** @param {number} kind @param {Uint8Array} payload */
function whole (kind, payload) {
  const m = new Uint8Array(1 + payload.length)
  m[0] = kind
  m.set(payload, 1)
  return m
}

/** Puts the parts of messages together: one per peer, since a peer's messages come in order. */
export class Parts {
  constructor () {
    /** @type {Map<string, { id: number, total: number, got: Uint8Array[], n: number, at: number }>} */
    this.open = new Map()
  }

  /**
   * @param {string} from who sent it (a device)
   * @param {Uint8Array} m a message from a peer: untrusted
   * @returns {{ kind: number, payload: Uint8Array } | null} null while parts are missing, or when it is malformed
   */
  add (from, m) {
    if (m.length === 0) return null
    const kind = m[0] & ~MORE
    if (kind > KIND.UPDATE) return null
    if (!(m[0] & MORE)) return { kind, payload: m.subarray(1) }
    if (m.length < 8) return null
    const id = (m[1] << 8) | m[2]
    const index = (m[3] << 8) | m[4]
    const total = (m[5] << 8) | m[6]
    if (total < 2 || total > PARTS_MAX || index >= total) return null
    let p = this.open.get(from)
    const now = Date.now()
    if (!p || p.id !== id || p.total !== total || now - p.at > KEEP_MS) {
      if (index !== 0) return null // the start was lost: nothing to put together
      p = { id, total, got: new Array(total), n: 0, at: now }
      this.open.set(from, p)
    }
    if (p.got[index]) return null
    p.got[index] = m.subarray(7)
    p.n++
    p.at = now
    if (p.n < total) return null
    this.open.delete(from)
    let length = 0
    for (const g of p.got) length += g.length
    const payload = new Uint8Array(length)
    let at = 0
    for (const g of p.got) { payload.set(g, at); at += g.length }
    return { kind, payload }
  }

  /** @param {string} from a peer that left */
  drop (from) { this.open.delete(from) }
}
