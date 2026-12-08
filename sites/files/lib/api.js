// The one place between the UI and the data. The app asks `connect()` for an adapter and never reaches for
// anything else: today that is the mock (lib/mock.js); spec 038's `hyper.files` has this very shape, so it drops in.
// Everything about holding, pinning and storage stays behind these calls (spec 032 changes what they mean).

import { createMock } from './mock.js'

/** @typedef {import('./logic.js').Entry} Entry */
/** @typedef {import('./logic.js').Person} Person */
/** @typedef {'owner' | 'admin' | 'trusted' | 'editor' | 'reader'} Role */
/**
 * @typedef {{ key: string, name: string, role: Role, members: number, online: number, state: 'ok' | 'offline' }} Space
 *   `offline`: no device that holds the space is reachable, so its tree can't be read now
 * @typedef {{ key: string, name: string, identity: string | null }} Chat identity: set for a friend's direct conversation, null for a group
 * @typedef {{ identity: string, name: string, role: Role, you: boolean, online: boolean, devices: number, seen?: number, write?: { allowed: boolean, from: 'role' | 'minRole' | 'override', folder: string | null } }} Member with a folder: whether the person writes there and why (`folder`: where the rule is set)
 * @typedef {{ minRole?: string | null, members?: Array<{ identity: string, write: boolean }> }} FolderRule who writes in a folder and below: the lowest role, and per person
 * @typedef {{ id: string, kind: 'folder' | 'file', name: string, version: number, by: { identity: string | null, name: string | null }, time: number, size: number | null, hash: string | null, changes: Array<'added' | 'edited' | 'renamed' | 'moved' | 'binned' | 'restored'>, counts: boolean }} Change one version of an entry, as SwarmFS's `history` says
 * @typedef {{ restored: Array<{ id: string, name: string, what: string[] }>, failed: Array<{ id: string, name: string, code: string, message: string }>, skipped: number, own: number, note: string | null }} RevertReport
 * @typedef {{ id: string, name: string, current: boolean, online: boolean }} Device
 * @typedef {{ path: string, space: string, folder: string, paused: null | 'missing' | 'mass-delete' | 'removed' | 'in-bin', mode?: 'all' | 'chosen', count?: number, blocked?: Array<{ path: string, folder: string }> }} Link blocked: local changes a folder rule forbids, with the folder whose rule it is
 * @typedef {Entry & { from: string, binned: number, by: Person }} BinEntry
 * @typedef {{ folder: string, path: string, size: number, trashed: number }} TrashEntry
 * @typedef {{ done: number, size: number, id: string, space: string, path: string }} Progress
 * @typedef {{ up: number, down: number, upRate: number, downRate: number, limit: number | null }} Bandwidth bytes since the engine started, bytes per second now, the upload limit in force
 * @typedef {{ phase: 'copy' | 'hash' | 'announce' | 'revert' | 'download' | 'place' | 'done', kind?: 'import' | 'download' | 'copy' | 'move' | 'revert', to?: string, done: number, size: number, id: string, space: string, path: string, all: { done: number, size: number, files: number, count: number } }} ImportProgress an import (Add files, Add folder, a drop): `done` and `size` are the current file's, `all` the whole job's; `id` is what `cancel` takes
 * @typedef {{ action: string, space?: string, path?: string, to?: string, reason?: string, count?: number, free?: number, floor?: number, id?: string, who?: string }} SyncEvent
 * @typedef {{ deviceName: string, minFree: number, showHoldings: boolean }} Settings minFree: bytes a fetch leaves free; showHoldings: members of a space see which of this person's devices hold a file
 * @typedef {{ pinned: number, requested: number, helping: number, cache: number, total: number }} Used bytes held on this device, by why
 * @typedef {{ id: string, name: string, path: string, size: number, pinned: boolean, held: boolean, partial: boolean, seeders: number | null, priority: 'critical' | 'normal' | 'low' }} SeedFile with `status({ files: true })`
 * @typedef {{ key: string, name: string, kind: 'files' | 'site', mode: 'browse' | 'rare' | 'mirror', cap: number | null, used: Used, health: number | null, atRisk: unknown[], atRiskCount: number, queue: Array<{ id: string, done?: number }>, files?: SeedFile[] }} SeedSpace health: an estimate, null where unknown
 * @typedef {{ cap: number | null, limit: number, used: Used, paused: boolean, spaces: SeedSpace[] }} SeedStatus SwarmFS's `seed.status()` (docs/api.md)
 * @typedef {'browse' | 'rare' | 'mirror'} SeedMode
 *
 * @typedef {object} Api
 * @property {() => Promise<Space[]>} spaces
 * @property {(name: string) => Promise<Space>} create
 * @property {(code: string) => Promise<Space>} join
 * @property {(space: string) => Promise<void>} leave
 * @property {(space: string, folder: string, o?: { after?: string, limit?: number }) => Promise<{ items: Entry[], complete: boolean }>} list folder: an id, or the space's key for the top
 * @property {(space: string, id: string) => Promise<Entry>} get
 * @property {(space: string, parent: string, name: string) => Promise<Entry>} mkdir
 * @property {(space: string, id: string, name: string) => Promise<Entry>} rename
 * @property {(space: string, id: string, folder: string) => Promise<Entry>} move
 * @property {(space: string, id: string) => Promise<void>} remove to the bin in a shared space
 * @property {(space: string) => Promise<BinEntry[]>} bin
 * @property {(space: string, id: string, version?: number, o?: { folder?: string }) => Promise<Entry>} restore without a version: out of the bin; with one (from `history`): that content as a new edit, `cancel(id)` stops the fetch
 * @property {(space: string) => Promise<{ removed: number, kept: number }>} emptyBin
 * @property {() => Promise<TrashEntry[]>} trash this device's: what syncing replaced or removed
 * @property {() => Promise<{ files: number, bytes: number }>} emptyTrash
 * @property {(space: string, id: string) => Promise<{ path: string, opened: boolean }>} open fetches into the cache, then opens (`opened: false`: an executable type, only shown in its folder); `cancel(id)` stops it
 * @property {(space: string, id: string) => Promise<{ bytes: Uint8Array, hash: string, name: string, size: number }>} read a text file's bytes for an editor (at most 5 MiB, `TOO_LARGE`), fetched first if not held; `hash` is the version, what `write` takes as `base`
 * @property {(space: string, id: string, bytes: Uint8Array, base?: string | null) => Promise<{ hash: string }>} write the next version of the entry (a rename of a temporary file); `base`: the `hash` `read` gave, another edit since is `CONFLICT` and nothing changes; none: overwrites
 * @property {(space: string, id: string) => Promise<{ device: string }>} collabJoin joins the live room of the people editing this file (needs write): what happens there comes as 'collab' events { space, entry, type: 'join' | 'leave' | 'message', device, identity, data? }, only from members who may write it; the room is left with `collabLeave` or when the page goes
 * @property {(space: string, id: string) => Promise<true>} collabLeave
 * @property {(space: string, id: string, bytes: Uint8Array, to?: string) => Promise<number>} collabSend a message (16 KB at most) to the other editors, or to one device: how many it reached
 * @property {(space: string, id: string) => Promise<{ url: string, type: string, name: string, size: number }>} view an address in this site to show or play the file with (images, audio, video), fetched first if not held; `cancel(id)` stops the fetch; `NOT_SUPPORTED`: a type not shown
 * @property {(space: string, id: string) => Promise<void>} reveal show the file on this device in the system's file manager
 * @property {(space: string, ids: string[], toSpace: string, folder: string) => Promise<Entry[]>} copy into a folder of this or another space (the new entries): free where this device holds the file, fetched first where not; `cancel(id)` of any of `ids` stops it
 * @property {(space: string, ids: string[], toSpace: string, folder: string) => Promise<Entry[]>} moveTo copy, then remove the originals (to the bin in a shared space)
 * @property {(space: string, ids: string[]) => Promise<{ path: string, count: number }>} download copies to a folder the shell's dialog picked (a folder keeps its structure); `cancel(id)` of any of `ids` stops it
 * @property {() => Promise<number>} cancelAll stops everything running (imports, downloads, copies, moves, reverts, fetches for opening): how many
 * @property {(id: string) => Promise<void>} cancel a fetch in progress, or an import by its progress id
 * @property {() => Promise<Bandwidth>} bandwidth
 * @property {(space: string, folder: string) => Promise<Entry[]>} addFiles the shell's picker
 * @property {(space: string, folder: string) => Promise<Entry[]>} addFolder
 * @property {(space: string, folder: string, files: File[]) => Promise<Entry[]>} drop
 * @property {(space: string) => Promise<{ devices: number, online: number, available: number }>} swarm available: percent of the files with a reachable copy
 * @property {(limit: number) => Promise<Array<{ space: string, spaceName: string, entry: Entry }>>} recent files across spaces, latest first
 * @property {(space: string, id: string, on?: boolean) => Promise<boolean>} star the person's own mark on an entry (every device of theirs; other members never see it)
 * @property {() => Promise<Array<{ space: string, spaceName: string, entry: Entry }>>} starred newest mark first
 * @property {(space: string, folder?: string) => Promise<Member[]>} members with a folder, each person also has `write`
 * @property {(space: string, folder: string) => Promise<{ rule: FolderRule | null, effective: (FolderRule & { folder: string }) | null }>} folderRule the rule set on the folder, and the one that applies (`effective.folder`: where it is set)
 * @property {(space: string, folder: string, rule: FolderRule) => Promise<true>} setFolderRule owner and admins; `{}` removes the rule
 * @property {(space: string, folder: string) => Promise<boolean>} canWrite
 * @property {(space: string, id: string, o?: { author?: string, limit?: number, after?: string }) => Promise<{ items: Change[], next: string | null }>} history newest first; a folder: everything under it
 * @property {(space: string, folder: string, asOf: number) => Promise<RevertReport>} revertFolder owner and admins; a job: `progress` says `phase: 'revert'`, `cancel(id)` stops it
 * @property {(space: string) => Promise<number>} keepVersions days
 * @property {(space: string, days: number) => Promise<true>} setKeepVersions owner and admins
 * @property {(space: string, o: { role: Role, uses: number, expires: number }) => Promise<string>} invite
 * @property {(space: string, code: string) => Promise<void>} revokeInvite
 * @property {(code: string) => Promise<{ link: string, svg: string }>} qr the invite as a hyperscape:// link and its QR code; rejects when the person turned QR codes off
 * @property {() => Promise<Chat[]>} chats the conversations an invite can be sent into: friends' and groups (needs the person's yes to contacts)
 * @property {(chat: string, code: string) => Promise<true>} sendInvite writes the invite into that conversation as a card to accept or decline
 * @property {(space: string, identity: string, role: Role) => Promise<void>} setRole
 * @property {(space: string, identity: string) => Promise<void>} removeMember
 * @property {() => Promise<Link[]>} links
 * @property {(space: string, folder: string) => Promise<Link>} link the shell's folder dialog
 * @property {(path: string) => Promise<void>} unlink
 * @property {(path: string) => Promise<void>} confirm applies a mass delete a paused link waits for
 * @property {(path: string) => Promise<string>} ignore the linked folder's rules, as text
 * @property {(path: string, text: string) => Promise<void>} setIgnore
 * @property {() => Promise<Settings>} settings
 * @property {(patch: Partial<Settings>) => Promise<Settings>} setSettings
 * @property {() => Promise<Device[]>} devices
 * @property {() => Promise<{ free: number, total: number, held: number }>} storage
 * @property {{ status: (o?: { files?: boolean }) => Promise<SeedStatus>, setMode: (space: string, mode: SeedMode) => Promise<boolean>, setCap: (space: string | null, bytes: number | null) => Promise<boolean>, setPriority: (space: string, id: string, level: 'critical' | 'normal' | 'low') => Promise<boolean>, pin: (space: string, id: string) => Promise<boolean>, unpin: (space: string, id: string) => Promise<boolean> }} seed what this device holds for others (spec 032): modes, caps, priority, pins, health; null space: the device
 * @property {(event: 'change' | 'sync' | 'progress' | 'members' | 'spaces' | 'seed' | 'bandwidth' | 'collab', fn: (e: any) => void) => () => void} on returns the off function; 'progress' is a Progress for a download, an ImportProgress for an import (it has `phase`)
 */

export { ApiError, errorText, codeOf } from './logic.js'

/**
 * The adapter: the real `hyper.files` when Hyperscape gives one (038), else the mock.
 * @param {{ mock?: import('./mock.js').MockOptions }} [o]
 * @returns {Api}
 */
export function connect ({ mock } = {}) {
  // any: the typedefs above are this app's own view of hyper.d.ts's `files`
  const real = /** @type {any} */ (globalThis).hyper?.files
  // the invite's delivery is Chat's: hyper.contacts, not hyper.files
  const contacts = /** @type {any} */ (globalThis).hyper?.contacts
  return real ? { ...real, qr: (/** @type {string} */ code) => /** @type {any} */ (globalThis).hyper.qr('invite', code), chats: () => contacts.chats(), sendInvite: (/** @type {string} */ chat, /** @type {string} */ code) => contacts.inviteToSpace(chat, code) } : createMock(mock)
}
