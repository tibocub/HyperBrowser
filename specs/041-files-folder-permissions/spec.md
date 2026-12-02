# Feature Specification: 041 — Files app: folder permissions, history and restore

**Status**: Draft, to review · **Needs**: 037/038/039 (Files app, `hyper.files`, real data: built), hypergraph 037 (scoped
rules, merged), SwarmFS 012 (folder rules, history, restore: merged)

SwarmFS now lets owner and admins limit who *writes* in a folder, and lets people restore earlier versions and admins
revert a folder. This spec brings both to the Files app and to `hyper.files`. Design is settled with the user (see
SwarmFS 012 and hypergraph 037); this spec only decides the page, the bridge and the words.

## Settled (do not reopen)

- Write permissions only; reading is never restricted (a folder some people must not read is a space of its own).
- A rule applies to a folder and below; the nearest rule wins; owner and admins always write; only owner and admins
  set rules. A rule has a `minRole` and per-person overrides.
- A revert is a new write. History only grows. Anyone with write in a folder may restore a *file* there; reverting
  others' changes across a folder (as of a time) is for owner and admins.
- Old content survives only while some device keeps it; admin devices keep versions for `keepVersions` days (30).
- Not in this spec: invites scoped to a folder, folder-admins, revert by author, read restriction, previews.

## Bridge: `hyper.files`

- **FR-001** New methods, in the preload list (`shell/site-preload.cjs`), the bridge (`shell/files-bridge.js`), the
  engine (`engine/files.js`) and `sites/hyper.d.ts` (a test checks the lists agree), thin over the drive:
  `folderRule(space, folder)`, `setFolderRule(space, folder, rule)`, `canWrite(space, folder)`,
  `history(space, id, { author?, limit?, after? })`, `restore(space, id, version, { folder? })` (cancel through the
  existing `cancel`), `revertFolder(space, folder, asOf)` (job: progress and cancel like downloads), `keepVersions(space)`
  and `setKeepVersions(space, days)`. Types are the SwarmFS ones (`docs/api.md` there), not redefined loosely.
- **FR-002** `members(space, folder)` is no longer `NOT_SUPPORTED` for a folder: each person also has
  `write: { allowed, from, folder }`. `invite`, `setRole`, `removeMember` keep their top-only rule (roles stay per
  space); the `folder` argument of those three is removed from the types and the preload if nothing uses it.
- **FR-003** Errors: `NOT_ALLOWED` carries `folder` (the folder the rule is set on) to the page; a new text
  mapping in the app's `errorText`: "Only admins can change files in *Policies*" (naming the role from the rule when
  known), `CONTENT_UNAVAILABLE`: "No device that holds this version is online". Nothing leaks a path.
- **FR-004** Permissions: the existing `files` consent covers all of it; who may call what is enforced by the drive,
  not by the page. Mock (`sites/files/lib/mock.js`) implements the same behaviour (rules with inheritance, history,
  restore, revert) so the UI is testable without an engine; the contract test runs over the mock and the real engine.

## The app

- **FR-005** **Folder permissions dialog**, from a folder's menu ("Permissions…", visible to everyone, editable only
  for owner and admins; others get it read-only). Shows: the effective rule and where it comes from ("Inherited from
  *Projects*" / "Set on this folder" / "Space roles"); a "Who can write here" choice: *As the space says* (no rule), or
  *Only* + a role (Admins / Moderators / Members, the roles the space has); a list of people with an override
  (*can write* / *cannot write*, remove) and "Add a person" (the same search as "Send to"). Shows each override's
  effect against the rule above. Save writes the rule; "Remove rule" clears it. A reader stays a reader: the dialog
  says so next to an override that can't take effect.
- **FR-006** **When you can't write here**: `canWrite(folder)` (refreshed on folder change and on a `members` or
  `change` event) greys out New, Upload, Drop, Move, Rename, Delete and Paste with one reason line in the folder
  header ("Only admins can change files here, set on *Policies*"); the drop zone says so instead of "Drop to add";
  a refused write that still happens (a race) shows the `NOT_ALLOWED` text as a toast. A lock marker on folders that
  carry a rule (tree and list), tooltip with the rule.
- **FR-007** **History panel** (a drawer like People) for the selected file or folder: newest first, who, when, what
  (added, edited, renamed, moved, binned, restored), size; filter by person; paged. A file's version has **Restore**
  (needs write; otherwise disabled with the reason); restoring shows progress while the bytes are fetched, can be
  cancelled, and ends with a toast or the `CONTENT_UNAVAILABLE` text. A binned entry offers Restore to its place.
  Hidden-history spaces say "This space doesn't keep a history" instead of the panel.
- **FR-008** **Revert folder…** (owner and admins, from a folder's menu and the History panel header): choose a
  point in time (Last hour / Today / Yesterday / pick date and time), a clear summary of what it does ("Every file in
  *Projects* goes back to how it was on Mon 12:00, including changes by you; files added since go to the bin"),
  a confirm, then a report: restored / could not restore (with why) / already as it was. The report is one dialog the
  person can copy. A revert is a job in the transfers panel (progress, cancel).
- **FR-009** **Settings** (owner and admins): "Keep old versions for N days" (default 30), with the sentence that
  only devices of owners and admins keep them and that others' restores may find nothing when no device is online.
- **FR-010** Linked folders: a change the rules forbid is listed by the sync status as blocked (SwarmFS 012); the
  Files app shows it where it shows link problems today, with the rule's folder, and never as "synced".
- **FR-011** Wording is plain ("Only admins can change files here"), not rule jargon; all new controls follow the
  theme (`.hb-*` components; no per-app visual hacks), keyboard-operable, labelled for screen readers, and work in the
  three layouts (narrow, medium, wide).

## Tests

Contract: every new method over mock and real engine, including the errors with `folder`. Unit (`sites/files/lib`):
the rule dialog's state (inherit / only role / overrides, read-only for non-admins), the disabled-state reason, the
history list shaping and filter. Real-app selftest (`shell/selftest/files.cjs`): set a rule on a folder as owner, a
member's controls grey out with the reason, restore a version, revert a folder and see the report; no script error.
Two-engine scenario (like 039's): admin sets a rule, member's write is refused, admin writes, member restores their
own file, admin reverts the folder.

## Docs

`sites/home/files.hmd` (roles are per space; a folder can have its own rule; history and restore; what "revert" does;
what can't be restored and why), `docs/files.md`, `docs/site-api.md`, `sites/hyper.d.ts`, `CHANGELOG` if the repo keeps one.

## Open for review (recommended answers in brackets)

1. Entry points: folder context menu plus toolbar button in the header [both]; History also from a file's menu [yes].
2. Revert preview: list what would change before confirming [not in v1; the summary sentence and the report only].
3. Role names in the "Only" choice: the space's own role names, custom roles included [yes, by rank].
