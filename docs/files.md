# Files (the file manager)

`sites/files` is the official file manager ("Hyper Files"), a SwarmFS client: vanilla ES modules, no build step, no
framework. It is an official app (`preset:files` in `scripts/apps.js` and `shell/preset.json`; the preset line has no
key until the owner runs `npm run apps:publish`, as for the IDE). Its `site.json` asks for `space` (only a site with
it gets `window.hyper`) and `files` (the permission of `hyper.files`, [site-api.md](site-api.md#files)).

`lib/api.js` `connect()` gives the real `hyper.files` when Hyperscape provides one, else the **mock** (`lib/mock.js`),
which has the same shape (`test/files-contract.test.js` runs the same assertions on both). The mock stays for the tests
and the browser-less preview. User documentation: `sites/home/files.hmd` (the Help dialog links to it).

## The viewer

Double-click or Enter on a picture, a sound or a video opens it in the viewer, over the list (`sites/files/lib/viewer.js`): a picture is an `<img>`, a sound an `<audio>`, a video a `<video>` with the browser's own controls and codecs (measured in this Electron: H.264, H.265, VP9, AV1, AAC, MP3, FLAC, Ogg, Opus all play, no WASM needed). Left and right go through the other viewable files of the folder, Escape closes, and "Open with the system app" (also in the menu) keeps the old way for anything else. Space still selects a row. A file this device does not hold is played from the peers: `view` asks SwarmFS for a reader (`drive.stream`) and gives the page an address backed by it (`readStream`: the groups asked for come first, so a seek is a read somewhere else and the first seconds of a video need the first few hundred KiB). Only what the player reads, and 2 MiB after it, is fetched: looking at a file does not download it, and no file is made. What was fetched is kept as a partial of the seed (served to others, evicted when room is needed, like any rare file); "Download" and "Open with the system app" are what fetch a whole file. The shell reads a piece at a time as the player takes bytes and stops when the player gives a range up; a reader lives while it is read and ten minutes after. Measured on loopback, a 64 MiB file: the first 256 KiB read 18 to 28 ms after the download started and a seek to the middle 11 to 115 ms (two runs: the spread is the disk and the first connection), where the whole file takes about 2.5 s (measured when the transfer went on to the whole file; now only the ranges are fetched). Checked in the real shell by `shell/selftest/media.cjs` (audio plays and seeks, a picture shows, ranges answer 206, another site's token is nothing) and by the viewer and editor screens of `shell/selftest/files.cjs` at three widths.

### Text: the editor

Text and code files (`viewKind` says `text`) open in the same viewer, in CodeMirror (the IDE's bundle, copied to `sites/files/vendor/` by `scripts/ide-vendor.mjs`, loaded only when a text file opens). The page reads the bytes with `hyper.files.read` (at most 5 MiB, `TOO_LARGE` otherwise: "Open with the system app" is offered), fetching the file first if this device does not hold it, with the `hash` of the version it got. It saves by itself 1.5 s after the last keystroke, on Ctrl+S, and before the viewer closes or goes to another file, with `hyper.files.write(space, id, bytes, base)`: the engine writes a new file of its own (`files/<space>/<time>-<n>/content`, a temporary name then a rename: never a torn file; a new one each time because Windows cannot rename over a file that is open), and SwarmFS's `replace(id, path, { base })` records it as the entry's next version and this device's held copy. The person's own file and a cache file are never written to. `base` is the `hash` the editor started from: if the entry's content is another one by then, nothing is changed and the editor shows a banner ("Use their version" reloads theirs, "Keep mine" saves over it: the history keeps both). Who cannot write the folder (a reader, a folder rule) gets the text read-only. The status line says Unsaved, Saving…, Saved or why not. With other people editing the same file the text is shared live (below).

### PDF

### Co-editing

Who may write a text file and opens it joins a live room of that file (`collabJoin`: engine/live.js, one room per file on the space's own connections, nothing stored in it) and shares a Yjs document with the others there (`sites/files/lib/collab.js`; Yjs and y-codemirror.next are in the Files copy of the editor bundle, built by `scripts/ide-vendor.mjs`). The first to open starts the document from the file's text; one who arrives takes it from whoever is there; people who start at the same moment add the file once, because the first text is made by one author everyone shares. Typing goes out as Yjs updates (cut into parts of 12 KB for the room's 16 KB limit: `frames.js`), cursors and selections with the person's name and colour as awareness, drawn by y-codemirror.next. A line above the text says how many people are editing now and who; the status says "Editing together". Undo undoes only your own changes.

The file is written by one of the editors, the one whose device sorts first, after a pause as before (the others' changes reach it as they are typed): one version in the history for a session, not one per person. When that editor closes, the next takes over, and the one who is left alone writes what is unsaved. The writer tells the others the new version (`SAVED`) so that the next writer's `base` is right; a version saved by somebody who is not in the room is still a conflict, with the same banner. The engine passes on only what members who may write that file say (it asks for who may, as for `write`, every 5 s): a reader or an editor a folder rule shuts out is not heard, since what the room holds is what gets saved. Measured by tests: two real engines share a 285 KB file (over twenty messages) and merge edits made at once (`test/files-api.test.js`), and the logic runs against a fake room in `test/files-collab.test.js`.

Not done: a badge in the list for files being edited now (it would need a room per visible file), people who only read (they see saved versions, not the live text), co-editing of PDFs, sheets and documents.

A `.pdf` opens in the viewer drawn by PDF.js (`sites/files/vendor/pdf/`, Apache-2.0, pinned in `scripts/pdf-vendor.mjs`, 5.5 MiB with its fonts, colour profiles and WASM decoders; loaded only when a PDF opens; `sites/files/lib/pdf.js`). The file comes from the same address as a picture (`view`, with byte ranges, so a PDF not held yet shows its first page before the rest is here: PDF.js asks for the ranges it needs through a range transport). It has the text layer (select, copy), links, page and zoom buttons, and for who can write the folder the annotation editor: highlight, text and drawing, and form fields are filled in the page. The edits are saved after a pause (4 s), on Ctrl+S and when the viewer closes, as the next version of the file (`write`, so 5 MiB at most for now: a bigger PDF is shown and its edits are not saved, with the reason on the status line), with the same conflict banner as text; the version it started from is the entry's `hash` at the time it was opened.

Chromium's own PDF viewer (PDFium) was tried first and is not used: the shell's guards block the extension it needs (`ERR_BLOCKED_BY_CLIENT`), opening it would mean letting a browser extension into every site view, and it can only "download" its edits, not give them back. A PDFium WASM build was not spiked: PDF.js held a 200-page file's script heap at 5 MB, and the memory of a heavy scanned file is measured when one is at hand (spec 042). `shell/selftest/pdf.cjs` (in `npm run test:sandbox`) opens a 200-page PDF by ranges in the real shell, checks the first page is drawn, its text found, the page count and that a save gives a PDF back.

## Run it for real

The app is a site: publish it into a throwaway engine folder and open it in the shell started on that folder, so
nothing of yours is touched:

```bash
node engine/cli.js publish sites/files --dir /tmp/hb-files --once   # prints the site's key, then stops (the shell needs the folder)
npx electron . --dir /tmp/hb-files                                     # paste the key in the address field
```

Another device is another engine on the same machine (`engine/index.js` `start` over `engine/protocol.js` `pair`, a
site with `permissions: ['space', 'files']` allowed through `site.consent` and `site.permit`; see `test/files-api.test.js`).
`--remote-debugging-port=<n>` lets a script drive the page (a drag with `files: [paths]` through
`Input.dispatchDragEvent` is a real drop with real paths). The pickers (Upload, Sync to a folder) are native dialogs and
cannot be driven; `test/files-bridge.test.js` covers them with the dialogs passed in.

## Open it in a browser (the mock)

Outside Hyperscape there is no `window.hyper` and nothing injects the theme, so a small dev server does both:

```bash
node scripts/files-preview.js 5179
```

Then open `http://localhost:5179/scripts/files-preview.html#files/studio`. The hash is `#<screen>/<space>/<folder id>`
(`home`, `files`, `bin`, `settings`). `?latency=0` removes the mock's delays. `scripts/files-preview.html` links
`shell/ui/theme.css` (the components) and the app's `app.css`; it is not part of the site.

## Structure

| File | What it is |
|---|---|
| `index.html`, `app.css`, `site.json`, `icon.svg` | the page, its look (tokens `--hb-*` from the shared theme), the manifest |
| `app.js` | the shell: sidebar, top bar (search, bell, device), routes, drawers, the folder tree's wiring |
| `lib/api.js` | **the adapter's contract** (typedefs) and `connect()`: the real `hyper.files` if there is one, else the mock |
| `lib/mock.js` | the mock: in memory, with latency, progress, offline holders, errors; see below |
| `lib/logic.js` | pure: sort, filters, the virtual window, search, size and time text, names; `ApiError` |
| `lib/files.js` | the Files screen: list and grid, virtual scrolling, selection, menus, dialogs, drag and drop |
| `lib/pages.js` | Home, Bin, Settings, the Help dialog |
| `lib/people.js` | the People panel, invite and roles dialogs (the invite dialog's "Send to" search sends it into a Chat conversation), the swarm card, the activity list |
| `lib/rules.js`, `lib/permissions.js` | folder permissions (spec 041): the pure part (role choices, the dialog's draft, the reason a folder is read-only, history lines, revert wording and report) and the parts with a DOM (the permissions dialog, the History drawer, the revert dialog and its report) |
| `lib/activity.js` | sync events and members coming and going as lines, for the bell, Home and the panel |
| `lib/ui.js`, `lib/menu.js` | dialogs (a sheet on a phone), menus, toasts; `menu.js` is `sites/menu.js` copied (a site loads only its own files) |
| `lib/tree.js` | the sidebar's folder tree: the IDE's `fileTree` copied and cut to folders |
| `lib/icon.js` | the 1-bit icon set: 12 × 12 grids written as text; edit a grid and the app follows |
| `lib/dom.js` | `h(tag, props, ...kids)` |

Everything is typed with JSDoc under `sites/jsconfig.json` (strict `checkJs`); `sites/hyper.d.ts` has `files` (038) for the real one.

## The adapter

`connect()` returns an object with these calls (all async; `space` is the space's key; `folder` is an entry id, or the
space's key for the top). Errors are `ApiError` with SwarmFS's codes (`NOT_FOUND`, `EXISTS`, `NOT_AVAILABLE`,
`NOT_ALLOWED`, `CANCELLED`, `INVALID_NAME`, `MOVE_INTO_SELF`, `INVITE_*`). The full shapes are the typedefs in
`lib/api.js`.

| Group | Calls |
|---|---|
| Spaces | `spaces()` → `Space[]` (`key`, `name`, `role`, `members`, `online`, `state`: `'ok'` or `'offline'`), `create(name)`, `join(code)`, `leave(space)` |
| Entries | `list(space, folder, { after, limit })` → `{ items, complete }` (pages of 100; `after` is the last id), `get(space, id)`, `mkdir(space, parent, name)`, `rename(space, id, name)`, `move(space, id, folder)`, `remove(space, id)` |
| Bin and trash | `bin(space)`, `restore(space, id)`, `emptyBin(space)` → `{ removed, kept }`, `trash()`, `emptyTrash()` |
| Bytes | `open(space, id)` → `{ path, opened }` (fetches, then opens: a file fetched into the cache is opened through a hard link under its own name in `opened/<hash start>/`, so the app's title shows the name, not the hash; `opened: false`: an executable, only shown), `reveal(space, id)`, `download(space, ids)` → `{ path, count }` (copies to a folder the person picks, keeping a folder's structure, 4 files at a time; not the cache), `copy(space, ids, toSpace, folder)` and `moveTo(...)` → the new entries (into a folder of this or another space, folders with all under them, a taken name getting a number; a file this device holds is added in place on the same file, so no bytes are copied, and one it does not hold is fetched first into the engine's own folder of the destination space; `moveTo` removes the originals, to the bin in a shared space, only when every copy was made; `cancel(id)` stops it), `cancel(id)`, `addFiles(space, folder)`, `addFolder(space, folder)`, `drop(space, folder, files)` |
| Reach | `swarm(space)` → `{ devices, online, available }`, `recent(limit)`, `storage()` → `{ free, total, held }` |
| View | `view(space, id)` → `{ url, type, name, size }`: an address in the site itself (`hyper://<site>/.hb/view/<token>`) for showing or playing a file of a type Chromium shows by itself (pictures, audio, video), fetched into the cache first if this device does not hold it; `NOT_SUPPORTED` for any other type. The shell answers the address from the file with byte ranges (`shell/media.js`), so a seek in a video is a new range; a grant lasts as long as the site's view and is never shared between sites. The page never sees a path. |
| Stars | `star(space, id, on = true)`, `starred()` → `[{ space, spaceName, entry }]`: the person's own marks (SwarmFS's personal space, so on every device of theirs; other members never see them), newest first. The menu says Star or Remove star, a starred row carries a star, Home lists them above the recent files. |
| People | `members(space, folder?)` (with a folder each person has `write: { allowed, from, folder }`), `invite(space, { role, uses, expires })` → code, `revokeInvite`, `setRole(space, identity, role)`, `removeMember(space, identity)` (roles are per space) |
| Folder rules | `folderRule(space, folder)` → `{ rule, effective }`, `setFolderRule(space, folder, rule)`, `canWrite(space, folder)`: who writes in a folder and below |
| History | `history(space, id, { author, limit, after })` → `{ items, next }`, `restore(space, id, version?, { folder? })`, `revertFolder(space, folder, asOf)` → report, `keepVersions(space)`, `setKeepVersions(space, days)` |
| Send an invite | not `hyper.files`: `lib/api.js` adds `chats()` and `sendInvite(chat, code)` to the adapter over `hyper.contacts.chats` and `hyper.contacts.inviteToSpace` ([chat.md](chat.md#files-space-invitations)); `site.json` lists `"contacts"`, asked when the dialog first needs it (the mock has three fake conversations) |
| Linked folders | `links()` → `{ path, space, folder, paused, count?, blocked? }`, `link(space, folder)`, `unlink(path)`, `confirm(path)`, `ignore(path)`, `setIgnore(path, text)` |
| Settings | `settings()` → `{ deviceName, minFree }`, `setSettings(patch)`, `devices()` |
| Seed | `seed.status({ files })`, `seed.setMode(space, mode)`, `seed.setCap(space \| null, bytes \| null)`, `seed.setPriority(space, id, level)`, `seed.pin(space, id)`, `seed.unpin(space, id)`: what this device holds for others (spec 032) |
| Events | `bandwidth()`, `on('change' \| 'sync' \| 'progress' \| 'members' \| 'spaces' \| 'seed' \| 'bandwidth', fn)` → off |

An entry is SwarmFS's: `{ id, kind, name, parent, size, mtime, by, holders }`, a holder `{ device, identity?, name, online,
path? }` (`path` only for this device). **On this device** is a holder with a `path`; **Unavailable** is no holder online
and none here. `progress` carries `{ space, id, path, done, size }` (SwarmFS's `fetching` events); `sync` is SwarmFS's
sync event. Everything about holding, pinning and storage (`storage`, `swarm`, the filter chips) stays behind these
calls: the smart seed handler (spec 032) changes what they mean, not the UI.

### Transfers: imports and the meter

Every long operation is a **job** told on `progress` as `{ space, id, kind, to, phase, path, done, size, all }`: `kind` is `import`
(`addFiles`, `addFolder`, `drop`), `download`, `copy`, `move` or `revert`; `to` the name of the space an import, copy or move
goes into; `phase` is `copy` (an import's fallback only: bytes of the current file, counted as it is copied), `hash` (no
bytes: SwarmFS's `add` gives none, request F23), `announce`, `download`, `place` (a copy or move, item by item), `revert` or
`done`; `all` is the whole job (`done` and `size` bytes, `files` finished of `count`). An import adds each file where it
lies (SwarmFS's `add` with the entry's name: no copy of the bytes, the person's file is only read), then the space's
holdings are announced; a file inside a folder linked here is the one exception: it is an entry already, so a copy goes
into the engine's folder and is added from there. At most 4 events a second a job.

`cancel(id)` takes a job's `id` (also a download's entries, as before) and stops it **wherever it is**: a file being hashed is
stopped within a batch of 64 MiB (SwarmFS's `add` takes the job's signal), a fetch between groups, a copy between chunks and
entries; what was added stays, and the call rejects with `CANCELLED`. `cancelAll()` stops everything running (jobs and the
fetches that open a file) and says how many. The page lists the jobs with a Cancel that is never disabled (it says
"Stopping…" until the job ends); with two or more it adds a window that asks what to stop (tick some, or none) and a
"Cancel everything" that is always in view.

`bandwidth()` is `{ up, down, upRate, downRate, limit }`: bytes swarmwire sent and received since the engine started
(its `traffic` counter, content bytes), the rates over the last half second, and the upload limit in force (null: none).
The `bandwidth` event gives the same, twice a second while a page listens. The top bar's meter and the Transfers
dialog (`lib/transfers.js`) show it with 30 seconds of history; the imports show under the page and in Activity.

### What the mock simulates

Latency per call; an import with its phases and cancel (`importMs`); a bandwidth that wanders; a download with progress and cancel, started by opening a file; one already under way; files held
only by offline devices (Unavailable); a folder listed with `complete: false` (Research); a space nobody is online for
(Old team: `list` fails with `NOT_AVAILABLE`); a space you may only read (Family vault: every change is refused, the UI
says why); an empty space; a conflict copy, paused links (mass delete, missing folder), a low-space event, a member
joining; and a folder of 10 000 entries (Field archive › Raw).

### Who holds a file

SwarmFS shows another person's devices as holders only when they chose to show their holdings (`has` records), and writes
those records when holdings are turned on and after a linked folder's pass, not after `add`, `fetch` or `pin`. So
`engine/files.js` turns them on for each listed space and again after those calls (`settings().showHoldings`, a switch in
Settings; request F21 in `specs/requests-to-swarmfs.md`). Without it every file of someone else reads Unavailable even
though fetching works.

### Keeping files for others (seed)

Settings has "Keeping files for others": the device budget (`seed.setCap(null, bytes)`), and per space the mode
(`seed.setMode`: *Only what I open or keep* = `browse`, *Also help with files few others have* = `rare`, *Keep everything* =
`mirror`) and its budget; `rare` without a budget is refused (`NEEDS_CAP`, said in words). The entry menu has *Keep on this
device* / *Stop keeping on this device* (`seed.pin` / `unpin`, read from `seed.status({ files: true })`). A folder is pinned as a whole (what is added later is kept
too); it counts as kept when every file under it is (the page looks at up to 2000), and stopping also frees the files under it pinned one by one. The page redraws
on the `seed` event.

## The screens

Home (spaces, recent files, the swarm card, recent activity), Files (breadcrumbs, filters, sort, list and grid, the New
menu, Share), Bin (the space's shared bin, this device's trash), Settings (device, devices, free-space floor, linked
folders with their ignore rules, unlink), the People panel, the bell, search (⌘K / Ctrl K: a walk of `list` in the
current space, nothing indexed) and Help ("How it works"). Pause sync is not offered: SwarmFS has none.

**Virtual scrolling.** `list` gives pages of 100. In name order pages are fetched as the scroll nears the end; any other
order or filter needs every page, so they load one after the other (the sorting is redone every tenth page, not every
page). Only the rows in view (plus a few) are in the DOM: `windowRows` in `logic.js`, with spacers for the rest.

**Selection and keys.** Click selects; Ctrl and Shift extend; double-click or Enter opens; Space toggles; arrows, Home,
End, Page keys move; F2 renames; Delete deletes; Ctrl A selects all; Menu or Shift F10 opens the actions menu. A tap
opens on a phone until something is selected, then it selects; a long press (or Select in the row menu) starts the selection. Rows drag onto folders (rows, breadcrumbs, the tree) to move;
files dropped from the system upload. Double-click is read from the click's `detail`, not a `dblclick` listener: the first
click redraws the rows. The List and Grid buttons are a radio group (`aria-checked`, arrows move the choice), saved per
device. **Download** (the menu and the footer) calls `download(space, ids)`: the shell's folder dialog gives the
destination and the engine copies what the ids name there (a folder keeps its structure; the tree is walked first, so each
file's name is reserved, then 4 files are fetched at once: asking, opening and flushing a file are waits the others hide); the selected rows show the
progress, and "Cancel download" in the footer stops it. While something is selected the footer (under the list) shows
the selection's actions in place of its note, so the list keeps its size. An Unavailable entry is drawn muted
(`.hb-dim`, `--hb-dim` in the theme) with its icon dimmed. The space menu is as wide as its button (`width` of `popMenu`, `.hb-menu.is-fit`).

**Back, Forward, Up.** Back and Forward are the shell's own buttons (and Alt+Left, Alt+Right): each place (route, space,
folder) is a `history.pushState` entry whose hash is `#route/space/folder` (`persist` in `app.js`), and `popstate` shows
it again (`showHash`, also how a reload and the start restore the place; showing one does not push another). If the frame
refuses `history` the places still work, without Back. Up (the app's own button) opens the folder above.

**Responsive** (the theme's `.hb-panels`): wide, three columns; under 1100 px the People panel slides over the content;
under 700 px the sidebar is a drawer, the bottom nav is Home, Files, +, Activity, People, dialogs and menus are bottom
sheets and targets are 40 px (44 px for breadcrumbs, links, selects). Under 500 px high (a landscape phone) the compact
list layout applies too (`narrow()` in `lib/ui.js` and the `app.css` media queries agree), keeping the sidebar, and the
footnote shows only while something is selected. Dialogs trap focus (native `showModal`) and give it back.

## Folder permissions, history and revert

Writing (never reading) can be limited per folder; the nearest rule up the tree wins; owner and admins always write.
`files.js` asks `canWrite` and `folderRule` of the folder it shows (on opening it, and on a `members` or `change`
event): when the person can't write, New, Upload, Move, Rename, Delete and the rest grey out, the header says why
("Only admins can change files here, set on Policies.", `writeReason` in `rules.js`), and the drop zone says the same
instead of "Drop to add". A refused write that still happens (a race) is `NOT_ALLOWED` with the folder the rule is
set on; `errorText` names it from `knownRules`, which the app fills whenever it learns a rule (a folder's name and
role, never a path). A lock marks a folder with a rule in the list and the tree (`folderRule` of each folder seen, once,
until a rule changes).

- **Permissions…** (a folder's menu, and the lock button in the header; everyone sees it, owner and admins change it):
  where the rule comes from, "As the space says" or "Only" + a role, exceptions per person (each with what it does
  against the rule above: a reader stays a reader, admins always write), Save and Remove rule. The "Only" choices are
  the ranks the people of the space hold (`roleChoices`): admins, moderators if anyone is one, members; a custom role such
  as trusted ranks as a member in hypergraph, so it is not a choice of its own.
- **History** (a file's or folder's menu, and the header button): a drawer in People's place, newest first, who, when,
  what, size, a filter by person, paged. **Restore** a version needs write in its folder; the bytes are fetched from an
  online holder with a progress bar and Cancel; no holder gives "No device that holds this version is online". A binned
  entry offers "Restore to its place". A space that hides its history says so. A restore is a new write: history only grows.
- **Revert folder…** (owner and admins; a folder's menu and the History drawer): a point in time, a sentence saying what
  it does, a confirm, then one report (restored, could not restore and why, already as it was; copyable). It runs as a job
  in the Transfers panel (an unmeasured bar, Cancel). The History of the whole space (the top) is merged by the engine from
  its entries' histories, because SwarmFS's `history` does not take the top itself yet.
- **Settings → Old versions** (owner and admins): days that owner and admin devices keep old versions (default 30).
- A linked folder's change that a rule forbids is listed in Settings under its link, and Home says "blocked", never "Synced".

The mock has the same behaviour (rules with inheritance, history, restore, revert, a space where you are a member held out of
*Policies*, a space that hides its history); `test/files-rules.test.js` tests the app's logic and the mock, the contract test
runs the new calls on mock and real, and `test/files-api.test.js` has the two-engine scenario.

## Tests

- `test/files-rules.test.js`: folder rules in the app (dialog state, the reason line, history lines, revert wording) and in the mock.
- `test/files.test.js`: sorting, filters, the history stack, the virtual window, search, text helpers, the icon grids, and the mock's behaviour.
- `shell/selftest/files.cjs` (in `npm run test:sandbox`): every screen at 375, 768 and 1440 px, light and dark; no page
  scroll, no script error, 40 px targets on a phone; at 360x740, 412x915 and 740x360 the search field, the list height,
  long press and 44 px targets; the 10 000-entry folder draws a window of rows. `FILES_SHOTS=<folder>`
  saves a screenshot of each case.
- `test/files-api.test.js`: the real handler against SwarmFS, one and two engines: spaces, entries, drop, fetch with
  progress and cancel, bin and restore, invites and roles, linked folders, settings, `seed.*`, and the app's own
  two-device scenario (holders shown, rename, role change, pin, bin and restore), and the folder-rules scenario (a rule set, the member refused with the folder, an override, restore, the admin's revert).
- `npm run perf:files`: the 10 000-entry scenario in that window (all pages in for a size sort, rows drawn: 11 to 16
  of 10 000) and `perf/files-engine.mjs` on the real engine (10 000 folders made, the first page, a walk of every page
  as the search does, a 100 MB fetch between two engines with its progress events). Both append to `perf/history.jsonl`.
  The engine part takes about 25 minutes, nearly all of it making 10 000 entries (`mkdir` costs about 124 ms at that size);
  `node perf/files-engine.mjs --entries 1000 --mb 20` is the quick form. On this size: first page 223 ms, a walk of every
  page 26 s (request F22), 32 progress events for 100 MB.
