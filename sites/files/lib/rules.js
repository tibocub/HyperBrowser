// Folder rules, history and revert: the pure part (no DOM, no adapter). Unit-tested (test/files-rules.test.js).

import { whoText, errorText, sizeText, timeText } from './logic.js'

/** @typedef {import('./api.js').Change} Change */
/** @typedef {import('./api.js').RevertReport} RevertReport */
/** @typedef {import('./api.js').FolderRule} FolderRule */

/**
 * The "Only …" choices a space has: one per rank its people hold. Hypergraph ranks owner and admin above moderator
 * above member, and a custom role (trusted, editor) ranks as a member, so it is no choice of its own.
 * @param {Array<{ role: string }>} people
 * @returns {Array<{ value: string, label: string }>}
 */
export function roleChoices (people) {
  const roles = new Set(people.map((m) => m.role))
  return [{ value: 'admin', label: 'Admins' },
    ...(roles.has('moderator') ? [{ value: 'moderator', label: 'Moderators and admins' }] : []),
    ...([...roles].some((r) => !['owner', 'admin', 'moderator', 'reader'].includes(r)) ? [{ value: 'member', label: 'Members who can write' }] : [])]
}

/**
 * What one override does against the rule above it, said next to it; null when it does what it says.
 * @param {{ write: boolean }} o @param {{ role: string, name: string } | undefined} who
 */
export function overrideEffect (o, who) {
  if (!who) return null
  if (who.role === 'owner' || who.role === 'admin') return `${who.name} ${who.role === 'owner' ? 'is the owner' : 'is an admin'} and always writes: this changes nothing.`
  if (who.role === 'reader') return `${who.name} is a reader and stays one: this changes nothing.`
  return o.write ? `${who.name} can write here, whatever the rule says.` : `${who.name} cannot write here, whatever the rule says.`
}

/**
 * Where a folder's rule comes from, the dialog's first line.
 * @param {{ effective: { folder: string } | null }} r @param {string} folder @param {string} top the space's key @param {(id: string) => string} nameOf
 */
export function ruleSource (r, folder, top, nameOf) {
  if (!r.effective) return 'Space roles: the roles of the space decide who writes here.'
  if (r.effective.folder === folder) return folder === top ? 'Set on the whole space.' : 'Set on this folder.'
  return r.effective.folder === top ? 'Inherited from the whole space.' : `Inherited from ${nameOf(r.effective.folder)}.`
}

/**
 * The dialog's state from `folderRule`: 'inherit' (no rule of its own) or 'role' (only a role and above), the
 * overrides, and whether what the dialog shows can be changed.
 * @param {{ rule: FolderRule | null }} r @param {boolean} manager owner or admin
 */
export function ruleDraft (r, manager) {
  return { mode: /** @type {'inherit' | 'role'} */ (r.rule?.minRole ? 'role' : 'inherit'), minRole: r.rule?.minRole ?? 'admin', overrides: (r.rule?.members ?? []).map((m) => ({ ...m })), readOnly: !manager }
}

/** The rule to save from a draft: none ({}) when it says nothing. @param {ReturnType<typeof ruleDraft>} d @returns {FolderRule} */
export function ruleOfDraft (d) {
  return { ...(d.mode === 'role' ? { minRole: d.minRole } : {}), ...(d.overrides.length ? { members: d.overrides } : {}) }
}

/**
 * Why the controls are grey, one line for the folder's header; '' when the person writes here.
 * @param {{ allowed: boolean, effective: { minRole?: string | null } | null, reader: boolean }} s @param {string} where the folder the rule is set on, named
 */
export function writeReason ({ allowed, effective, reader }, where) {
  if (allowed) return ''
  if (reader) return 'You can read this space but not change it.'
  if (!effective) return 'You can’t change files here.'
  return `${effective.minRole ? whoText(effective.minRole) : 'Only some people'} can change files here, set on ${where}.`
}

const WHAT = { added: 'Added', edited: 'Edited', renamed: 'Renamed', moved: 'Moved', binned: 'Moved to the bin', restored: 'Restored' }
/** A history line: what happened, by whom, when, how big. @param {Change} c @param {number} [now] */
export function changeLine (c, now = Date.now()) {
  return { what: c.changes.map((k) => WHAT[k]).join(', ') || 'Changed', who: c.by.name || 'Someone', when: timeText(c.time, now), size: c.size == null ? '' : sizeText(c.size), ignored: !c.counts }
}

/** The people who changed things, for the filter, in the order first seen. @param {Change[]} items @returns {Array<{ identity: string, name: string }>} */
export function authorsOf (items) {
  /** @type {Map<string, string>} */
  const seen = new Map()
  for (const c of items) if (c.by.identity && !seen.has(c.by.identity)) seen.set(c.by.identity, c.by.name || 'Someone')
  return [...seen].map(([identity, name]) => ({ identity, name }))
}

/**
 * Whether a version of a file can be restored by this person, else why not. The newest version is what the file is now.
 * @param {Change} c @param {boolean} newest @param {boolean} canWrite
 */
export function restoreState (c, newest, canWrite) {
  if (c.kind === 'folder') return { ok: false, why: 'Only a file’s versions are restored; a folder is reverted.' }
  if (!c.counts) return { ok: false, why: 'The space’s rules refused this change: it never took effect.' }
  if (!canWrite) return { ok: false, why: 'You can’t change files here.' }
  return newest ? { ok: false, why: 'This is the current version.' } : { ok: true, why: '' }
}

/** The choices for "go back to": an hour ago, midnight, midnight before. @param {number} [now] */
export function revertPoints (now = Date.now()) {
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  return [{ label: 'Last hour', at: now - 3600000 }, { label: 'Today (midnight)', at: midnight.getTime() }, { label: 'Yesterday (midnight)', at: midnight.getTime() - 86400000 }]
}

/** What a revert will do, in words. @param {string} folderName @param {number} asOf @param {number} [now] */
export function revertSummary (folderName, asOf, now = Date.now()) {
  const when = new Date(asOf).toLocaleString('en', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, ...(now - asOf > 6 * 86400000 ? { month: 'short', day: 'numeric' } : {}) })
  return `Every file in ${folderName} goes back to how it was on ${when}, including changes by you; files added since go to the bin. The history keeps everything, so you can revert again.`
}

/** The report of a revert as plain text, to copy. @param {RevertReport} r @param {string} folderName */
export function reportText (r, folderName) {
  /** @param {string} head @param {string[]} lines */
  const list = (head, lines) => (lines.length ? [head, ...lines.map((l) => '  ' + l)] : [])
  return [`Revert of ${folderName}`,
    ...list(`Restored (${r.restored.length}):`, r.restored.map((x) => `${x.name} (${x.what.join(', ')})`)),
    ...list(`Could not restore (${r.failed.length}):`, r.failed.map((x) => `${x.name}: ${errorText({ code: x.code, message: x.message })}`)),
    `Already as it was: ${r.skipped}`, ...(r.note ? [r.note] : [])].join('\n')
}
