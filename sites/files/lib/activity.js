// What the swarm tells the person, kept for the bell, Home and the side panel: sync events, members coming and
// going, and what this person did here. In memory only: a log of the session.

import { sizeText } from './logic.js'

/** @typedef {{ at: number, icon: string, text: string, kind: 'info' | 'warn' | 'error', space?: string, unread: boolean }} Note */

/** @type {Record<string, string>} */
const PAUSED = {
  missing: 'its folder is gone or not plugged in',
  'mass-delete': 'many files would be removed: check, then confirm',
  removed: 'you were removed from the space',
  'in-bin': 'its folder is in the bin'
}

/**
 * A sync event as a line, or null when it isn't worth one.
 * @param {import('./api.js').SyncEvent} e @param {(space: string) => string} nameOf
 * @returns {Pick<Note, 'icon' | 'text' | 'kind'> | null}
 */
export function describe (e, nameOf) {
  const file = e.path?.split(/[\\/]/).pop() ?? ''
  const where = e.space ? ' in ' + nameOf(e.space) : ''
  const who = e.who ?? 'You'
  switch (e.action) {
    case 'conflict': return { icon: 'copy', kind: 'warn', text: `Two edits of ${file} met: both are kept${e.to ? ' (' + e.to + ')' : ''}.` }
    case 'paused': return { icon: 'warning', kind: 'warn', text: `Sync of ${e.path ?? 'a folder'} paused: ${PAUSED[e.reason ?? ''] ?? e.reason ?? 'see Settings'}${e.count ? ' (' + e.count + ' files)' : ''}.` }
    case 'resumed': return { icon: 'refresh', kind: 'info', text: `Sync of ${e.path ?? 'a folder'} resumed.` }
    case 'low-space': return { icon: 'warning', kind: 'warn', text: `Low space: ${sizeText(e.free ?? 0)} free, under the ${sizeText(e.floor ?? 0)} you keep. Downloads wait.` }
    case 'error': return { icon: 'warning', kind: 'error', text: e.reason ?? 'Something went wrong' + where + '.' }
    case 'fetched': return { icon: 'down', kind: 'info', text: `${file} is on this device now.` }
    case 'cancelled': return { icon: 'close', kind: 'info', text: `Download of ${file} cancelled.` }
    case 'updated': return { icon: 'file', kind: 'info', text: `${who} updated ${file}${where}.` }
    case 'added': return { icon: 'plus', kind: 'info', text: `${who} added ${e.count && e.count > 1 ? e.count + ' files' : file}${where}.` }
    case 'removed': return { icon: 'bin', kind: 'info', text: `${who} removed ${file}${where}.` }
    case 'renamed': case 'moved': return { icon: 'file', kind: 'info', text: `${who} ${e.action} ${file}${where}.` }
    default: return null
  }
}

/** @param {import('./api.js').Api} api @param {(space: string) => string} nameOf */
export function createActivity (api, nameOf) {
  /** @type {Note[]} */
  const items = []
  /** @type {Set<() => void>} */
  const subs = new Set()
  /** @param {Omit<Note, 'at' | 'unread'>} n */
  const push = (n) => { items.unshift({ ...n, at: Date.now(), unread: true }); if (items.length > 100) items.pop(); for (const f of subs) f() }
  // a fetched file's path is its cache name: the entry has the real one
  api.on('sync', async (e) => {
    const name = e.space && e.id && (e.action === 'fetched' || e.action === 'cancelled') ? (await api.get(e.space, e.id).catch(() => null))?.name : null
    const d = describe(name ? { ...e, path: name } : e, nameOf)
    if (d) push({ ...d, space: e.space })
  })
  api.on('members', (e) => {
    for (const m of e.joined ?? []) push({ icon: 'people', kind: 'info', text: `${m.name || 'Someone'} joined ${nameOf(e.space)}.`, space: e.space })
    for (const m of e.left ?? []) push({ icon: 'people', kind: 'info', text: `${m.name || 'Someone'} left ${nameOf(e.space)}.`, space: e.space })
  })
  return {
    items,
    log: push,
    get unread () { return items.filter((n) => n.unread).length },
    markRead () { for (const n of items) n.unread = false; for (const f of subs) f() },
    clear () { items.length = 0; for (const f of subs) f() },
    /** @param {() => void} fn */
    subscribe (fn) { subs.add(fn); return () => subs.delete(fn) }
  }
}
