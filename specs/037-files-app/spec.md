# Feature Specification: 037 — Files app: the UI on mock data

**Status**: Draft · **Needs**: 036 · **Blocks**: 038, 039

The Hyper File Manager is an official site, `sites/files/`: vanilla ES modules, no build step, one adapter object
(`lib/api.js`) between the UI and data. This spec builds the whole UI against a **mock adapter** (in-memory,
with latency, progress, offline holders, errors), reviewed at desktop, tablet and phone widths before any engine
work. The adapter's shape is the contract 038 implements.

Layout: copied from the design example (sidebar, file list, People panel); look: HyperBrowser's (036).

## Screens

- **Sidebar**: brand, space switcher (create, join), nav **Home / Files / Bin**, folder tree (reuses the IDE's
  `fileTree`, copied: a site loads only its own files), local-storage line, Settings, Help.
- **Top bar**: search (⌘K; walks `list` in the current space, no index), bell, device menu.
- **Home**: all spaces with state, recent files (by modified time), the swarm card ("N devices online · X%
  available"), recent activity from live events.
- **Files**: breadcrumbs, title, "N items · held on N devices", **Share** (header shortcut: the invite dialog)
  and **New** (Upload files, Upload folder, New folder); toggle chips **All / On this device / Unavailable**; sort;
  list/grid toggle. Columns: Name, Size, Modified, Available from (square-initial pile of holders). A row shows a
  progress bar while fetching, with cancel. Virtual scrolling; pages of 100 from `list`.
- **People panel** (per space; slide-over on medium and narrow): members with online dot and role, "+" and
  **Manage members** open the invite and roles dialogs. Roles: owner, admin, trusted, editor; Reader shown
  disabled with the reason. The panel and dialogs take an optional folder scope so per-folder and recursive
  permissions (next core spec) need no redesign.
- **Bin**: two parts, the space's shared bin (restore, empty) and this device's trash (empty).
- **Settings**: device name, my devices (online or not), free-space floor, ignore rules per linked folder,
  pause sync (only if SwarmFS offers it, else dropped), "Sync this space to a folder" / unlink.
- **Bell**: sync events (conflict copies, paused links, low space, errors, members joining or leaving).
- **Help panel**: "How it works": records vs bytes, "Unavailable", bin vs trash, linked folders; links to the long
  guide in `sites/home` (039).
- Context menu and ⋯: Open, Show in folder, Rename, Move, Delete, Details; multi-select, drag to move, drop to
  upload. Out of v1: copy, star, versions, moving between spaces, previews.

## Requirements

- **FR-001** UI complete on the mock adapter: every state (empty, loading, offline, error, progress,
  `complete:false`, conflict, paused link).
- **FR-002** Responsive at the 036 breakpoints; keyboard usable; accessible names; light and dark.
- **FR-003** 1-bit pixel icon set (`lib/icon.js`), file types told apart by shape, accent only for selection and
  progress.
- **FR-004** `sites/hyper.d.ts` gets no new API yet; the adapter is typed with `@typedef`s (strict `checkJs`).
- **FR-005** Registered in `scripts/apps.js` only when 039 lands (the prototype loads from disk).
- **FR-006** Tests: adapter-level unit tests (sorting, filters, virtual window), a framecheck at 3 widths; perf
  scenario on 10 000 mock entries.
