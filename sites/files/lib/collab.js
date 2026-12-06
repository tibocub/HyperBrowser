// People editing one text file together (spec 042 step 8): a Yjs document shared through a live room of the file (the engine's
// collab* calls), nothing stored there. The file itself is written by one of them, the editor whose device sorts first, from
// what all have made: so it is one version in the history, not one per person. A person arriving takes the document from whoever
// is there; the first one starts it from the file's text, the same bytes for everyone who starts at once, so those merge.
import { cut, Parts, KIND } from './frames.js'

const ASK_AGAIN_MS = 3000 // a peer that has not answered yet (its identity may not be known to the engine yet) is asked again
const WAIT_MS = 1500 // how long a person arriving waits for the document of those already there
const ALONE_MS = 400 // how long to look for them when nobody has said they are there
const OWN = new Set(['local', 'leave', 'timeout']) // awareness origins that are not a device
const START_CLIENT = 1 // the author of the first text: the same for everyone, so that starting together adds the text once

/**
 * @typedef {{ device: string, identity: string | null }} Peer another device in the room
 * @typedef {{ Y: any, Awareness: any, encodeAwarenessUpdate: Function, applyAwarenessUpdate: Function, removeAwarenessStates: Function }} Lib Yjs and its awareness (vendor/editor.js); any: its own types are not read here
 * @typedef {{ name: string, color: string, colorLight: string }} User how the others see this person's cursor
 */

/**
 * @param {object} o
 * @param {import('./api.js').Api} o.api
 * @param {string} o.space
 * @param {string} o.entry
 * @param {string} o.text the file's text now: what the document starts as when nobody has it
 * @param {Lib} o.lib
 * @param {User} o.user
 * @param {() => void} [o.onPeers] who is in the room changed
 * @param {() => void} [o.onLeader] whether this device writes the file changed
 * @param {(hash: string) => void} [o.onSaved] another editor saved the file: its new version
 */
export async function startCollab ({ api, space, entry, text, lib, user, onPeers = () => {}, onLeader = () => {}, onSaved = () => {} }) {
  const { Y, Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates } = lib
  const doc = new Y.Doc()
  const ytext = doc.getText('t')
  const awareness = new Awareness(doc)
  awareness.setLocalStateField('user', user)
  /** @type {Map<string, Peer>} */
  const peers = new Map()
  /** @type {Map<string, Set<number>>} device -> the awareness clients it brought: gone when it leaves */
  const clients = new Map()
  const parts = new Parts()
    let me = ''
  let synced = false
  let closed = false
  let sent = 0
  /** @type {() => void} */
  let done = () => {}
  const ready = new Promise((resolve) => { done = () => resolve(undefined) })

  /** @param {number} kind @param {Uint8Array} payload @param {string} [to] */
  async function send (kind, payload, to) {
    if (closed) return
    const id = sent++ & 0xffff
    for (const m of cut(kind, payload, id)) await api.collabSend(space, entry, m, to).catch(() => 0)
  }

  /** The first text: made by one author everyone shares, so applying it twice is applying it once. */
  function start () {
    if (synced) return
    synced = true
    if (ytext.length === 0 && text) {
      const first = new Y.Doc()
      first.clientID = START_CLIENT
      first.getText('t').insert(0, text)
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(first), 'start')
      first.destroy()
    }
    done()
    onLeader()
  }

  const leader = () => {
    for (const d of peers.keys()) if (d < me) return false
    return true
  }

  /** @param {string} device @param {number} kind @param {Uint8Array} payload */
  function heard (device, kind, payload) {
    if (kind === KIND.ASK) {
      if (synced) send(KIND.STATE, Y.encodeStateAsUpdate(doc, payload), device)
    } else if (kind === KIND.STATE) { // the whole document, answering our ask
      Y.applyUpdate(doc, payload, 'peer')
      if (!synced) { synced = true; done(); onLeader() }
    } else if (kind === KIND.UPDATE) { // what a person typed: not the whole document, so it does not say we have it
      Y.applyUpdate(doc, payload, 'peer')
    } else if (kind === KIND.AWARE) {
      applyAwarenessUpdate(awareness, payload, device)
    } else if (kind === KIND.SAVED) {
      let hash = ''
      for (const b of payload) hash += String.fromCharCode(b)
      if (hash) onSaved(hash)
    }
  }

  /** @param {{ type: string, space: string, entry: string, device: string, identity: string | null, data?: Uint8Array }} e */
  function onEvent (e) {
    if (closed || e.space !== space || e.entry !== entry || e.device === me) return
    const before = leader()
    if (e.type === 'join') {
      if (!peers.has(e.device)) peers.set(e.device, { device: e.device, identity: e.identity })
      send(KIND.ASK, Y.encodeStateVector(doc), e.device)
      send(KIND.AWARE, encodeAwarenessUpdate(awareness, [doc.clientID]), e.device)
      onPeers()
    } else if (e.type === 'leave') {
      peers.delete(e.device)
      parts.drop(e.device)
      const gone = clients.get(e.device)
      if (gone) removeAwarenessStates(awareness, [...gone], 'leave')
      clients.delete(e.device)
      onPeers()
    } else if (e.type === 'message' && e.data) {
      if (!peers.has(e.device)) { peers.set(e.device, { device: e.device, identity: e.identity }); onPeers() }
      const m = parts.add(e.device, e.data)
      if (m) heard(e.device, m.kind, m.payload)
    }
    if (before !== leader()) onLeader()
  }

  doc.on('update', (/** @type {Uint8Array} */ update, /** @type {unknown} */ origin) => {
    if (origin !== 'peer') send(KIND.UPDATE, update) // what this person typed, and the first text
  })
  awareness.on('update', (/** @type {{ added: number[], updated: number[], removed: number[] }} */ c, /** @type {unknown} */ origin) => {
    if (typeof origin === 'string' && !OWN.has(origin)) { // from a device: the clients it brought
      const set = clients.get(origin) ?? new Set()
      for (const i of c.added) set.add(i)
      for (const i of c.removed) set.delete(i)
      clients.set(origin, set)
      onPeers()
    } else if (!closed) {
      send(KIND.AWARE, encodeAwarenessUpdate(awareness, [...c.added, ...c.updated, ...c.removed]))
    }
  })

  const off = api.on('collab', onEvent)
  me = (await api.collabJoin(space, entry)).device

  // the document of those already there, or the file's text when nobody answers
  const began = Date.now()
  const watch = setInterval(() => {
    if (synced || closed) return
    const waited = Date.now() - began
    if (peers.size ? waited >= ALONE_MS + WAIT_MS : waited >= ALONE_MS) start()
    else if (peers.size && (waited - ALONE_MS) % ASK_AGAIN_MS < 100) for (const d of peers.keys()) send(KIND.ASK, Y.encodeStateVector(doc), d) // identities may not have been known to the engine at the first ask
  }, 100)

  return {
    doc, ytext, awareness, ready,
    /** this device */
    get device () { return me },
    /** the others in the room */
    peers: () => [...peers.values()],
    /** whether this device writes the file: the first of the editors by device */
    leader,
    /** tells the others the file was saved: its new version @param {string} hash */
    saved (hash) { send(KIND.SAVED, Uint8Array.from(hash, (c) => c.charCodeAt(0) & 255)) },
    /** the awareness clients a device brought: for colouring its entry in the list of people */
    clientsOf: (/** @type {string} */ device) => [...(clients.get(device) ?? [])],
    destroy () {
      if (closed) return
      closed = true
      clearInterval(watch)
      off()
      awareness.setLocalState(null)
      api.collabLeave(space, entry).catch(() => {})
      awareness.destroy()
      doc.destroy()
    }
  }
}
