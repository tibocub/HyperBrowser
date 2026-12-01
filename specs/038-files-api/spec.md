# Feature Specification: 038 — `hyper.files`: the engine and shell side

**Status**: Draft · **Needs**: 037's adapter contract, SwarmFS 010 · **Blocks**: 039

A permission-gated site API over the engine's one SwarmFS instance. Same path as `hyper.projects`: preload list ->
bridge -> engine handler; consent through `askPermit`.

## API (the adapter contract; names final in the PR)

- Spaces: `spaces()` (plain file spaces and IDE projects; sites, apps, circles, contacts, chat hidden), `create`,
  `join(code)`, `leave`.
- Entries: `list(space, folder, { after, limit })` -> `{ items, complete }` (items carry size, mtime, modified-by,
  holders), `mkdir`, `rename`, `move`, `remove`, `bin`, `restore`, `emptyBin`, `trash`, `emptyTrash`.
- Bytes: `open(space, id)` (fetch into the space's cache, then the OS default app), `reveal`, `download(space, id)`
  (shell folder dialog), `cancel(id)`, `addFiles` / `addFolder` (shell picks; copied into an engine-owned folder per
  space), drop upload (the preload turns dropped `File`s into paths; the page never supplies a path),
  `link(space)` (shell folder dialog) / `unlink` / `links`.
- People: `members`, `invite({ role, uses, expires })`, `revokeInvite`, `setRole`, `removeMember`.
- Settings: device name, `devices`, free-space floor, ignore rules (the engine reads and writes only the
  `.swarmfsignore` of a linked folder).
- Events: `change`, `sync`, `progress`, `members`, `spaces`.

## Requirements

- **FR-001** New permission `files` (`site.json`, manifest parsing, `QUESTIONS` text, `site.permit`); without it
  `NOT_ALLOWED`. Seven touch points as for `projects`: preload, bridge, consent, permit, manifest, engine handler
  (`engine/files.js`), selftest.
- **FR-002** Shell: native pickers (files, folder; `pickFolder` exists) and new `openPath` / `showItemInFolder`;
  every path comes from the engine or the dialog, never from the page; executable types (.exe, .bat, .cmd, .com,
  .msi, .scr, .ps1, .sh, .app …) are never opened, only revealed.
- **FR-003** `hyper.d.ts` and the preload stay in sync (the existing test); the engine side runs on Node and Bare
  (no Electron in the engine).
- **FR-004** Tests: engine handler against a real SwarmFS in a temp folder (two instances for holders, bin,
  invites), shell injection tests for path handling, sandbox suite, Bare suite.
- **FR-005** Docs: `docs/site-api.md` (the API), `docs/engine.md`, `docs/shell.md`.
