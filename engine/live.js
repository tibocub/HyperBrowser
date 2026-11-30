// Live rooms (hyper.room): messages between the pages open now, on a space's own connections. Nothing is stored.
// A page hears and reaches only the peers in the same room; hypergraph proves who they are.
import c from 'compact-encoding'
import b4a from 'b4a'

const PROTOCOL = 'hyperbrowser/live'
const EMPTY = b4a.alloc(0)
const JOIN = 0
const LEAVE = 1
const DATA = 2
export const MAX_BYTES = 16 * 1024
const MAX_NAME = 64
const MAX_ROOMS = 16 // per space: ours, and what one peer says it is in
// shortcut: reliable, ordered messages only; datagrams (a hypergraph change) if latency measured over this isn't enough.
// Each second: enough for a game's tics with room to spare.
const PER_SECOND = { messages: 1000, bytes: 1024 * 1024 }

/** compact-encoding's state has no types of its own: any */
const frame = {
  preencode (/** @type {any} */ s, /** @type {Frame} */ m) { c.uint.preencode(s, m.kind); c.string.preencode(s, m.room); c.buffer.preencode(s, m.data || EMPTY) },
  encode (/** @type {any} */ s, /** @type {Frame} */ m) { c.uint.encode(s, m.kind); c.string.encode(s, m.room); c.buffer.encode(s, m.data || EMPTY) },
  decode (/** @type {any} */ s) { return { kind: c.uint.decode(s), room: c.string.decode(s), data: c.buffer.decode(s) } }
}

/**
 * @typedef {{ kind: number, room: string, data: Uint8Array | null }} Frame an empty message decodes as null
 * @typedef {{ identity: string | null, device: string, send (i: number, msg: Frame): void }} Peer hypergraph's
 * @typedef {{ type: 'join' | 'leave', device: string, identity: string | null } | { type: 'message', device: string, identity: string | null, data: Uint8Array }} RoomEvent
 * @typedef {{ second: number, messages: number, bytes: number }} Budget
 * @typedef {{ peer: Peer, rooms: Set<string>, budget: Budget }} Known
 * @typedef {{ peers: Map<string, Known>, joined: Map<string, Set<(e: RoomEvent) => void>>, budget: Budget, allowed: (peer: Peer) => boolean }} State
 */

/** @param {string} code @param {string} message */
const error = (code, message) => Object.assign(new Error(message), { code })

/** @returns {Budget} */
const budget = () => ({ second: 0, messages: 0, bytes: 0 })

/** @param {Budget} b @param {number} bytes @returns {boolean} still within this second's share */
function spend (b, bytes) {
  const second = Math.floor(Date.now() / 1000)
  if (second !== b.second) Object.assign(b, { second, messages: 0, bytes: 0 })
  b.messages++
  b.bytes += bytes
  return b.messages <= PER_SECOND.messages && b.bytes <= PER_SECOND.bytes
}

/** @type {WeakMap<object, State>} */
const spaces = new WeakMap()

/** @param {any} space hypergraph's Space @returns {State} */
function stateOf (space) {
  const known = spaces.get(space)
  if (known) return known
  /** @type {State} */
  const s = {
    peers: new Map(),
    joined: new Map(),
    budget: budget(),
    // a private space: only who may read it now (a removed member's connection can still be open)
    allowed: (peer) => !!space.isPublic || space.memberConnections().some((/** @type {{ device: string }} */ m) => m.device === peer.device)
  }
  spaces.set(space, s)
  space.addProtocol(PROTOCOL, {
    messages: [{ encoding: frame, onmessage: (/** @type {Frame} */ m, /** @type {Peer} */ peer) => receive(s, m, peer) }],
    onopen: (/** @type {Peer} */ peer) => {
      s.peers.set(peer.device, { peer, rooms: new Set(), budget: budget() })
      for (const room of s.joined.keys()) peer.send(0, { kind: JOIN, room, data: EMPTY })
    },
    onclose: (/** @type {Peer} */ peer) => {
      const k = s.peers.get(peer.device)
      if (!k || k.peer !== peer) return
      s.peers.delete(peer.device)
      for (const room of k.rooms) tell(s, room, { type: 'leave', device: peer.device, identity: peer.identity })
    }
  })
  return s
}

/** @param {State} s @param {string} room @param {RoomEvent} event */
function tell (s, room, event) {
  for (const fn of s.joined.get(room) || []) fn(event)
}

/** @param {State} s @param {Frame} m a peer's: untrusted @param {Peer} peer */
function receive (s, m, peer) {
  const k = s.peers.get(peer.device)
  const size = m.data?.byteLength || 0
  if (!k || m.room.length > MAX_NAME || size > MAX_BYTES || !spend(k.budget, size) || !s.allowed(peer)) return
  const who = { device: peer.device, identity: peer.identity }
  if (m.kind === JOIN) {
    if (k.rooms.has(m.room) || k.rooms.size >= MAX_ROOMS) return
    k.rooms.add(m.room)
    if (s.joined.has(m.room)) peer.send(0, { kind: JOIN, room: m.room, data: EMPTY }) // so it hears of us too
    tell(s, m.room, { type: 'join', ...who })
  } else if (m.kind === LEAVE) {
    if (k.rooms.delete(m.room)) tell(s, m.room, { type: 'leave', ...who })
  } else if (m.kind === DATA && k.rooms.has(m.room)) {
    tell(s, m.room, { type: 'message', ...who, data: b4a.from(m.data || EMPTY) }) // a copy: the frame's bytes are the stream's
  }
}

/**
 * @param {any} space hypergraph's Space @param {unknown} room @param {(e: RoomEvent) => void} fn
 * @returns {() => void} leaves
 */
export function join (space, room, fn) {
  if (typeof room !== 'string' || !room || room.length > MAX_NAME) throw error('INVALID_PARAMS', `a room's name is 1 to ${MAX_NAME} characters`)
  const s = stateOf(space)
  let here = s.joined.get(room)
  if (!here) {
    if (s.joined.size >= MAX_ROOMS) throw error('TOO_MANY', `at most ${MAX_ROOMS} rooms at once`)
    s.joined.set(room, here = new Set())
    for (const k of s.peers.values()) if (s.allowed(k.peer)) k.peer.send(0, { kind: JOIN, room, data: EMPTY })
  }
  here.add(fn)
  for (const k of s.peers.values()) if (k.rooms.has(room)) fn({ type: 'join', device: k.peer.device, identity: k.peer.identity })
  return () => {
    if (!here.delete(fn) || here.size) return
    s.joined.delete(room)
    for (const k of s.peers.values()) k.peer.send(0, { kind: LEAVE, room, data: EMPTY })
  }
}

/**
 * @param {any} space @param {unknown} room one joined @param {unknown} data bytes
 * @param {{ to?: unknown } | null | undefined} opts to: one peer's device; none: everyone in the room
 * @returns {number} the peers it was sent to
 */
export function send (space, room, data, opts) {
  const s = spaces.get(space)
  if (!s || typeof room !== 'string' || !s.joined.has(room)) throw error('NOT_FOUND', 'not in that room')
  if (!(data instanceof Uint8Array)) throw error('INVALID_PARAMS', 'send bytes (a Uint8Array)')
  if (data.byteLength > MAX_BYTES) throw error('TOO_BIG', `a message is at most ${MAX_BYTES} bytes`)
  if (!spend(s.budget, data.byteLength)) throw error('TOO_MANY', 'too many messages this second')
  let n = 0
  for (const k of s.peers.values()) {
    if (!k.rooms.has(room) || (opts?.to && k.peer.device !== opts.to) || !s.allowed(k.peer)) continue
    k.peer.send(0, { kind: DATA, room, data })
    n++
  }
  return n
}
