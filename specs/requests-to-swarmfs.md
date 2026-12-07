# Requests to SwarmFS

What HyperBrowser needs from SwarmFS and doesn't work around (constitution IV). Newest first.

## F19. A readable name for a file fetched into the cache (2026-12-01, spec 038)

- **Need**: the Files app opens a file by fetching it into `app-storage/` (counted and evicted by the seed policy) and
  handing the path to the system's default app; "Show in folder" and the app's window title show the name.
- **Today**: a cache file must sit directly in `app-storage/` to be counted and evicted, so the engine names it
  `<hash><extension>` (the extension is what picks the app).
- **Ask**: a fetch into the cache that keeps the entry's name, e.g. `app-storage/<root>/<name>` counted and evicted as one
  file by `seed`.
- **Here meanwhile**: `engine/files.js` `open`: `<hash><ext>`.
- **Done here, no SwarmFS change needed (2026-12-05)**: what is opened is a hard link to the cache file named as the entry is, in
  `<engine folder>/opened/<hash start>/` (a copy where links are not possible); SwarmFS counts and evicts the cache file
  as before, and each open removes the links whose cache file is gone or that were not opened for a day.

## F20. Rename this device (2026-12-01, spec 038)

- **Need**: the Files app's Settings has a device name.
- **Today**: hypergraph keeps a device's name from `open` (`deviceName`) and has no way to change it.
- **Ask**: `hg.setDeviceName(name)` (a record of the personal space, shown by `devices()` on every device).
- **Here meanwhile**: the engine keeps a local label in `<engine dir>/files.json`, shown for the current device by
  `hyper.files.devices()`; other devices don't see it.

## F10. `site()` says "not a site" when the site's records are only late (2026-11-18, specs/research/bare-crash.md)

- **Seen**: under load (the Bare suite, 6 jobs), a site or instance reached but whose `site` record hadn't arrived
  within `timeout` (10 s by default; `useInstance` uses the default) failed with `NOT_FOUND` "not a site: KEY".
  `siteOf()` returns `{ site: null, complete: false }` on a timeout, and `site()` reads only `site`.
- **Ask**: `site()` throws `NOT_FOUND` only when `complete` is true; otherwise a timeout code (e.g. `TIMEOUT`,
  "the site's records didn't arrive within N s"), so a slow network isn't reported as a wrong key.
- **Here meanwhile**: nothing; the shell and pages show the "not a site" message as it comes.

## F9. Is a linked folder in step with its space? (2026-11-17, spec 025)

- **Need**: a project's Publish writes its files over the site's linked pages folder. If a co-author's publish is
  still arriving there, the files written over it become conflict copies and the old version stays published.
- **Today**: `Drive.list()`'s `holders` names this device for an entry even when it holds an older version of it.
- **Ask**: a way to know a linked folder is in step (every entry held here at its current version, nothing due),
  e.g. `sfs.inStep(localPath)` or the held root in `holders`.
- **Here meanwhile**: `engine/projects.js` `caughtUp` reads this device's `held` records (their `entry` and `root`)
  and compares them with each page's hash. Drop it once SwarmFS says so itself.

## F8. `Drive.link` on a space that is still closed leaves a dead link (2026-11-17, spec 024)

- **Seen**: a project (private files space) made on the PC, joined by the laptop (a second device): hypergraph keeps
  the space closed until used (its spec 015). `drive.link(top, folder)` writes the personal `added` record, then
  `_start` → `_listen` → `space.status()` throws "This space is closed until it is used". The link stays in
  `_live` with `live: false`: nothing is ever fetched, and `links()` lists it, so a caller can't tell.
- **Ask**: `link` (and `_start`) open the space first (`await space.ready()`); and a `_start` that fails leaves no
  half-made link (or `link` undoes its `added` record).
- **Here meanwhile**: `engine/projects.js` `attach` calls `hg.space(key).ready()` before `link`. Drop it once fixed.

## F7. A site that runs another site's code: an app's instance (2026-11-08, spec 009) — fixed on a branch, not merged

- **Done** on SwarmFS branch `007-app-instances` (worktree `.claude/worktrees/app-instances`), test
  `test/app-instances.test.js`. Shortcut: an instance keeps an empty pages sub-space (no special case in
  `site()`, `keep`, `held`); drop it if many instances per person ever cost too much.

- **Need**: federated apps (spec 009): an instance (one forum) is a space owned by its creator that runs an app's
  code. The engine must know, unforgeably, which app an instance belongs to, so an app reaches only its own
  instances and opening an instance's link loads the right code.
- **Ask**: the `site` record type gains `app` (string, at the end: an addition); `createSite(name, { app, types })`
  writes `{ app }` and makes no pages sub-space; `site(key)` of such a space gives a Site with `app` set and no
  pages (`read()` → `NOT_FOUND`). Only who may decide writes the `site` record (already so).

## F6. `leave()` then a visit: installing again keeps nothing (2026-11-07, spec 004) — fixed on a branch, not merged

- **Seen**: install, uninstall, `sfs.leave(key)`, visit again, `site.keep(true)`: `kept()` true, nothing in
  `kept/`. `leave()` kept the site's keeping pass (`_keepers`), which ran on the old, closed handles.
- **Fix**: branch `claude/leave-forgets-site` (SwarmFS worktree `.claude/worktrees/leave-rejoin`): `leave()`
  forgets the site's keeping pass, its check, and its members watch. Test in `test/install.test.js`.

## F5. Bytes held of a site on this device (2026-11-07, spec 002) — done

- **Done** in SwarmFS 006 (`main` 43946bc): `site.held()`. Used by HyperBrowser 003 (`site.held`).

- **Need**: the shell's toolbar shows what this device holds of the open site ("12.4 MB"), next to complete
  and peers.
- **Today**: SwarmFS knows each file it holds (`held` records, app storage) but has no count per site; the
  shell would have to read SwarmFS's private records.
- **Ask**: `site.held()` (or a field of a site's status) → bytes of that site's files held here (pages and
  uploads, inline ones included or not: say which).

## F4. Keep a visited site whole: "install" (2026-11-07, spec 002) — done

- **Done** in SwarmFS 006 (`main` 43946bc): `site.keep(true | false)`, `site.kept()`. Used by HyperBrowser 003
  (`site.keep`); the shell's "opened at launch" stand-in is gone.

- **Need**: HyperBrowser's "install" (Tibo): a site kept whole on disk, never evicted from app storage, and
  seeded; a bookmark stays cached and evicted as usual.
- **Today**: a visitor's files land in app storage and are evicted least-recently-read first; only an
  owner's uploads are kept (`_keep`).
- **Ask**: `site.keep(true | false)`: fetch every page and upload of the site, keep them out of eviction, and
  keep them as they change; `false` hands them back to app storage's usual rules. Remembered across restarts.

## F3. `close()` right after `sync()` leaks `sync()`'s interval (2026-11-07, spec 001)

- **Seen**: an engine closed within a moment of opening never lets its process exit. `sync()` sets its 10 s
  `setInterval` after a few awaits (`lib/swarmfs.js` `sync`: links started, `_watchSingles()`); `close()`
  clears `this._timer` at once, so a `close()` that comes first clears nothing and the interval runs forever.
- **Ask**: `close()` waits for a `sync()` in progress (or `sync()` checks for a close before setting the timer).
- **Here meanwhile**: the engine awaits its own `sync()` promise before `close()` (`engine/index.js` shutdown).
  Not a workaround of SwarmFS's behaviour: the right order anyway; drop the comment once fixed.

## F1. `createSite(name, { types })`: a dynamic site's own record types (2026-11-07, spec 001)

- **Need**: a dynamic site (the official forum) keeps its records in its own space, next to its pages (a site is
  one space, one key). Their types must be in the space.
- **Today**: `sfs.createSite(name)` calls `hg.createSpace({ name })`, which records SwarmFS's types only.
- **Ask**: `createSite(name, { types })` passing `types` (merged after SwarmFS's own) to `createSpace`; and later,
  once hypergraph can add types to one space (our request B1), a call to add types to an existing site.
- **Blocks**: the official forum's records through the site API.

## F2. `site.read` of a file nobody holds right now: `NOT_AVAILABLE` quickly (2026-11-07, note)

- Not a request yet: spec 001's tests use inline files only (≤ 60 KB). To check when the official site has big
  images: how long a page waits for a file no online member holds (fetch timeout 30 s by default).

## F11. Modified time and author on `Entry` (2026-12-01, spec 037)

- **Need**: the file manager's Modified column, sort, Home's recent files and the activity feed.
- **Ask**: `mtime` and `by` on `Entry`. **Plan**: SwarmFS spec 010 FR-001.

## F12. Byte progress and cancel for fetches (2026-12-01, spec 037)

- **Need**: a progress bar per file, a cancel button.
- **Ask**: `fetching` events with bytes done and total; `fetch(..., { signal })`. **Plan**: SwarmFS spec 010 FR-002.

## F13. `mkdir` (2026-12-01, spec 037)

- **Need**: "New folder" in a space; folders exist today only when a file is added.
- **Ask**: `drive.mkdir(name, { parent })`. **Plan**: SwarmFS spec 010 FR-003.

## F14. Seed policy: modes, caps, pins, `status()` (2026-12-01, spec 032)

- **Need**: the Files app shows and controls what this device holds for others and why.
- **Ask**: per space a mode (`mirror`, `rare`, `browse`), an optional cap in bytes, a wanted-seeders number; per
  file `pin`/`unpin` (local); `seed.status()` (per space: bytes pinned, requested, helping others, cache; health;
  at-risk list; fetch queue with progress; per file `pinned`, `held`, `partial`, `seeders`, `priority`), with events.
  Fetching and eviction follow spec 032 (priority, rarest first; most seeders evicted first; last copy kept).

## F15. Priority record (2026-12-01, spec 032)

- **Ask**: a record type in the space, `critical | normal | low` on a space, folder or file, written by editors and
  above; the closest wins. A hint: each device weighs it under its own caps.

## F16. Rarity from a per-file bitmap (2026-12-01, spec 032)

- **Ask**: on connect and on change, each device sends the members connected in a space one bitmap over the space's
  file list saying which files it holds; each device keeps locally when it last saw a peer holding a file; a seeder
  is seen in the last 7 days; never written to the space. `drive.list()` entries carry `seeders`. Per group stays
  swarmwire's (`have`/`holds`), used only for ranges (F18).

## F17. Link mode `chosen` (2026-12-01, spec 032)

- **Ask**: `drive.link(top, path, { mode: 'all' | 'chosen' })`. `chosen`: only pinned and opened files are placed in
  the folder; `all` is today's behaviour.

## F18. Partial holding of big files, phase 2 (2026-12-01, spec 032)

- **Ask**: in `rare` mode a device may hold only the rarest groups of a file above a threshold (256 MB to start), kept
  as a seeder and not completed (swarmwire already serves a download in progress; check that a restarted partial is
  served again). Per group rarity from swarmwire's `have`. After F14-F16.

## F21. Holdings records after `add`, `fetch` and `pin` (2026-12-02, spec 039)

- **Need**: the Files app shows a file as Unavailable when no *visible* holder is online. Another person's devices show
  as holders only through their `has` records (`showHoldings`), and those are written when holdings are turned on and
  after a linked folder's pass, not after `drive.add`, `drive.fetch` or `seed.pin`. A file added or fetched later is not
  announced, though its holder serves it.
- **Today**: the engine calls `showHoldings(true)` again after each of those (it rewrites the same setting): a stub.
- **Ask**: `syncHas` after `add`, `fetch` and `seed.pin` / `unpin` when the space's holdings are shown; and, for the
  shared spaces of the Files app, a default of showing holdings (or an entry flag `reachable` that says "a connected
  device of another person may serve it" without naming devices), so that a file is not Unavailable only because
  holdings are private.

## F22. `list` and `mkdir` cost grows with the folder's size (2026-12-02, spec 039)

- **Measured** (`npm run perf:files`, one engine, a folder of folders): 1 000 entries: first page 29 ms, a walk of every
  page 0.3 s, a `mkdir` 14 ms. 10 000 entries: first page 223 ms, a walk of every page 26 s (about 260 ms a page),
  a `mkdir` 124 ms (making all 10 000 took 20 minutes).
- **Need**: the Files app walks pages for a sort by size or date and for search; a big folder takes half a minute to
  load fully and each page waits as long as the whole folder takes to read.
- **Ask**: a `list` whose cost is the page's, not the folder's (an index by parent and name, or by the cursor), and a
  `mkdir`/`add` whose name check does not read the whole folder.

## F23. Progress of `add`'s hashing (2026-12-02)

- **Need**: the Files app shows an import as copy, hash, announce. The copy counts bytes (the engine copies the file
  itself, chunk by chunk); `drive.add` hashes the file with no callback, so the app can only show the hashing of a
  large file as unmeasured.
- **Today**: the engine tells `hash` with no bytes, then waits for `add` to return.
- **Ask**: `drive.add(path, { onprogress({ bytes, total }) })` (swarmwire's `downloadCollection` has the same shape),
  called at most a few times a second, and an abort `signal` if the hashing can stop.

## F24. A name for `add` (2026-12-04)

- **Need**: an upload adds the person's file where it lies, with no copy; a taken name has to become `name 2.ext` in the
  space while the file on disk keeps its own.
- **Today**: `drive.add` names the entry after the file, so the engine copied the file under the free name first.
- **Done**: `drive.add(path, { parent, name })` for a file (`INVALID_NAME`, and `INVALID_PARAMS` with a folder).
