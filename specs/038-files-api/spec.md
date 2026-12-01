# Feature Specification: 038 — `hyper.files`: the engine and shell side

**Status**: Built · **Needs**: the Files app's adapter contract (037), SwarmFS 010 and 011, 040's `seed.*` ·
**Blocks**: 039 (swap the mock for this)

A permission-gated site API over the engine's one SwarmFS instance. Same path as `hyper.projects`: preload list ->
bridge -> engine handler; consent through `askPermit`. **The contract is the Files app's adapter**
(`sites/files/lib/api.js`): `hyper.files` has exactly its shape, so the real one drops in for the mock. A test runs the
same assertions on both.

## The API

All async; `space` is a space's key; `folder` is an entry id, or the space's key for the top. Errors are
`{ name: 'HyperError', code, message }` with SwarmFS's and hypergraph's codes. Shapes: the typedefs in `lib/api.js`.

- **Spaces**: `spaces()` (plain files spaces and IDE projects; sites, apps' instances, circles, contacts and chat hidden),
  `create(name)`, `join(code)`, `leave(space)`.
- **Entries**: `list(space, folder, { after, limit })` -> `{ items, complete }`, `get`, `mkdir(space, parent, name)`,
  `rename`, `move`, `remove` (to the bin in a shared space), `bin`, `restore`, `emptyBin`, `trash()`, `emptyTrash()`.
  An entry is SwarmFS's: `id, kind, name, parent, size, hash, mtime, by, holders, seeders`.
- **Bytes**: `open(space, id)` -> `{ path, opened }`: fetches into SwarmFS's cache (below), then the shell opens it with
  the system's default app (`opened: false`: an executable type, only shown in its folder). `reveal(space, id)` shows the
  copy on this device. `cancel(id)` aborts the fetch of that entry (an `AbortSignal` can't cross the bridge, so the
  contract has no `stop` option). `addFiles(space, folder)` / `addFolder(space, folder)` (the shell's pickers) and
  `drop(space, folder, files)` (the preload turns dropped `File`s into paths with `webUtils.getPathForFile`): each file is
  **copied** into `<engine dir>/files/<space>/<n>/` and added in place from there (the original is untouched); a folder
  becomes entries (`mkdir`, then its files), not a linked folder. A name that is taken gets ` 2`, ` 3`... before the dot.
- **Reach**: `swarm(space)` -> `{ devices, online, available }` (an estimate from this device's view: the devices it
  knows and sees, the share of the first 1000 files with a copy here or at an online device), `recent(limit)`
  (files across spaces, latest first), `storage()` -> `{ free, total, held }` (the disk, and what this device holds for
  spaces: `seed.status().used.total`).
- **People**: `members(space)`, `invite(space, { role, uses, expires })` -> code, `revokeInvite`, `setRole`,
  `removeMember`. Per-folder permissions are not built: a `folder` argument other than the top is `NOT_SUPPORTED`.
- **Linked folders**: `links()` (only those of listed spaces: a site's pages folder is not shown), `link(space, folder)`
  (the shell's folder dialog; spaces are browse-only until the person links one), `unlink(path)`, `confirm(path)`,
  `ignore(path)` / `setIgnore(path, text)` (the engine reads and writes only the `.swarmfsignore` of a linked folder; the
  page names a link by the `path` `links()` gave it, never another).
- **Settings**: `settings()` -> `{ deviceName, minFree }`, `setSettings(patch)`, `devices()`. Both settings are this
  device's own, in `<engine dir>/files.json`; `minFree` is applied to SwarmFS as it is set and at start.
- **Seed** (spec 032/040; forwards to the engine's `seed.*`, which forwards to `sfs.seed`; no second mechanism):
  `seed.status({ files })`, `seed.setMode(space, mode)`, `seed.setCap(space | null, bytes | null)`,
  `seed.setPriority(space, id, level)`, `seed.pin(space, id)`, `seed.unpin(space, id)`. Modes `browse` (default), `rare`,
  `mirror`; caps per space and per device; priority `critical | normal | low`; pin is local to this device. `status` is
  SwarmFS's, limited to the spaces `spaces()` lists. "On this device" in the UI is a holder with a `path` or a pin; the
  health, at-risk list, queue and `used` split come from `seed.status`. `seed.pause` stays the shell's (battery).
- **Events**: `on(event, fn)` -> off. `change` `{ space }`, `sync` (SwarmFS's sync event, of listed spaces or none),
  `progress` `{ space, id, path, done, size }` (a `fetching` sync event), `members` `{ space, joined, left }`, `spaces`
  `{}`, `seed` (SwarmFS's seed event).

## Decisions

- **Spaces are browse-only.** What a person opens is fetched into **SwarmFS's cache** (`app-storage/`), under the name
  `<hash><extension>`, so spec 032's cap, eviction and `used.requested` count it. The earlier idea of an engine-owned
  per-space cache is dropped: bytes outside `app-storage/` would be outside every cap. (The hash name is shown by
  "Show in folder": request F19.) Uploads are the person's own files and live in `<engine dir>/files/`, outside the
  cache.
- **A path never comes from a page.** `link`, `addFiles` and `addFolder` take it from the shell's dialog (the bridge
  overwrites whatever the page sent); `drop`'s paths come from the preload; `open` and `reveal` get theirs from the
  engine. Executable types (`.exe .bat .cmd .com .msi .scr .ps1 .sh .app .jar .lnk .vbs .js .reg ...`) are only
  revealed, never opened.
- **Differences found against the first draft of the contract**: `open` loses its `stop` option and says whether it opened;
  the contract gains `seed.*` and `Link.mode`; an error reaches the page as a plain `{ name, code, message }`, so
  `errorText` reads any object with a `code` (the mock changed with it).

## Requirements

- **FR-001** New permission `files` (`site.json`, manifest parsing, `QUESTIONS` text, `site.permit`); without it
  `NOT_ALLOWED`; the first call asks. Seven touch points as for `projects`: preload, bridge, consent, permit, manifest,
  engine handler (`engine/files.js`), selftest.
- **FR-002** Shell: the pickers (files, folder) and new `openPath` / `showItemInFolder`; every path comes from the
  engine or the dialog; executable types are never opened.
- **FR-003** `hyper.d.ts` and the preload stay in sync (the existing test); the engine runs on Node and Bare (no Electron
  in it).
- **FR-004** Tests: the handler against a real SwarmFS (two engines: holders, bin and restore, invites, roles, progress and
  cancel, mkdir, link and unlink), the shell's path handling, a contract test over the mock and the real one.
- **FR-005** Docs: `docs/site-api.md`, `docs/engine.md`, `docs/shell.md`, `docs/files.md`.

## Not built (requests F19, F20 in `specs/requests-to-swarmfs.md`)

- A readable name for a fetched cache file (F19); renaming this device (F20: `settings().deviceName` is a local label
  shown in `devices()` until hypergraph has one).
- `swarm().available` and `recent()` read the tree and the records, bounded; a SwarmFS summary would be cheaper.
- Per-folder roles; `seen` (last seen) on a member.
