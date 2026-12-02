# 032 Seed handler

One device can serve only so much: disk, announce slots, upload. The seed handler spends what a device is willing to
give on what the network needs most (the rarest data first, the most important first), so peers split the load
instead of everyone keeping everything until the limit breaks. The Files app (036-039) shows and controls it.
Grilled with the maintainer. **Design only**: the code is the later specs at the end.

Builds on hypergraph's own spec 032 (visited public sites stay cached; announce slots go to the sites with the
fewest seeders; per-file bitmaps), which stays the mechanism for **sites**. This spec is the device-level policy and
the controls, for **files spaces** first. Circle holding (hypergraph 023/024, 5 copies) keeps its own
placement; it only draws on the same budget (below).

## What is limited

- **Disk**: a budget (below), and the `minFree` floor of SwarmFS, which no budget goes under.
- **Announce slots**: about 32 topics per device (a site takes 2). SwarmFS announces nothing per file, bytes move
  over the member connections of a space, so one space of 10,000 files costs the same one announce as a space of one:
  the slot question is **per space**; the disk question is **per file** (by hash). No bundling of files is needed.
- **Upload**: one optional rate cap per device. Connections (Hyperswarm's 64) stay its business.

## Decisions

### Unit and rarity

- **Space** for announce slots, **file (its hash)** for disk and rarity, **whole site** for sites (hypergraph 032).
  Rarity of groups inside one file stays swarmwire's (rarest first).
- **Seeders of a file** = other devices seen holding it in the last 7 days (the window of hypergraph 024's holder
  replacement). Never this device: the same number answers "fetch it?" (it isn't held) and "drop it?" (how many
  remain).
- **How it is known**: each device sends, to the members connected in a space, one bitmap over the space's file
  list saying which files it holds, on connect and on change (as hypergraph 032 does for sites), and remembers per
  device when it last saw it holding. Bitmaps and last-seen stay local: never written to the space. `showHoldings`
  stays what it is, a choice to show holdings by name; rarity doesn't depend on it. An estimate: only connected
  peers are seen.
- **Per group** (16 KiB) knowledge already exists one layer down: swarmwire peers tell each other which groups of a
  root they hold (`want` → `have`, then `holds`), for connected peers, per root. It costs a message per root and
  peer, so it is **not** used for every file: phase 1 uses the per-file bitmap above, and phase 2 asks swarmwire
  per group only for the big files it holds in ranges.

### Modes, per space

| Mode | Holds | Default for |
|---|---|---|
| **Mirror** | everything of the space | a space on the person's own devices only (linked, mode `all`) |
| **Rare** | what was asked for, plus files with fewer than the wanted seeders, up to the budget | a helper's spaces it was told to keep |
| **Browse** | only what was opened or pinned | every space on a phone or computer |

- **Nothing is fetched unasked on a personal device unless the person turns `Rare` on** for that space, and `Rare`
  needs a cap (suggested: the smaller of 5 GB and 10% of free disk). The helper
  offers `Mirror` (replicate fully), `Rare` ("replicate when rare") or `off` per space.
- **Wanted seeders** (per space, changeable): fewer than 3 other seeders is "rare". Priority moves it: critical
  wants 5, normal 3, low 1.
- Rare fetching asks the rarest first within a priority level, critical first. A rare file nobody online holds
  stays due and is tried again when a peer connects (SwarmFS's retries).
- **Battery or metered network** pauses fetching for others (Rare) on a device; serving continues. Desktop reads
  Electron's power API; metered detection waits for a phone app.
- **Upload cap**: one optional rate per device, for serving.

### Budget

- A budget is optional at two levels: **per device** and **per space**. Each one set is enforced, so the lowest wins;
  an unset level limits nothing. `minFree` is always a floor.
- It replaces the separate numbers of today (the circles' `share`, the helper's `share`): `share` becomes the
  device level. Circle copies handed to this device, and the site cache, draw on it too.
- The order of use when it is short: pinned, then circle copies handed to this device, then own spaces' rare files,
  then visited sites. Breaking changes are free (no users yet): old settings are not migrated.

### Priority and pins

- **Priority**: critical, normal (default) or low, on a space, a folder or a file; the closest setting wins. It is a
  **shared hint**, a record in the space written by editors and above, so peers and helpers spend their budget wisely.
  Each device (a helper too) weighs it, and the per-space cap bounds what any space can take, so a member marking
  everything critical can't eat everyone's disk.
- **Pin on this device** is local only: fetched, held, never evicted, placed in the linked folder. It says nothing
  about rarity.

### Selective sync

- A linked folder gets a **mode**: `all` (today: every file of the folder) or `chosen` (only pinned files and what
  was opened). The disk shows what is held; the Files app lists the rest. **No placeholders** (files shown but not
  there): out of scope.
- "On this device" = pinned or held, per file and per folder.

### Where fetched files live

SwarmFS today evicts only files in app storage (`<instance>/app-storage`, cap `appStorageMax`, 1 GiB, least recently
read first) and keeps pinned site files in `app-storage/kept/`, never evicted. Files fetched by `Rare` mode go in
that store, never into a person's linked folder; a pin moves a file to `kept/`, as `site.keep` does. The device cap
generalises `appStorageMax`. A `held` record has no pin field today (`root`, `path`, `size`, `mtime`, `space`,
`entry`): pin is a place or a new field.

### Eviction

Replaces `_evict`'s read-recency rule. When over a cap or near `minFree`, in this order, never touching pinned data: low priority before normal before
critical; inside a level, the file with the most seeders first, then the least recently read.
**Last copy**: a file no other device was seen holding in 7 days is never dropped to make room: fetching stops and the
person is told.

### Health

Per space, one number: the share of its bytes, weighted by priority, that have at least the wanted seeders. Bands:
90% and up good, 50 to 90% watch, under 50% at risk. Next to it the **at-risk list** (0 or 1 seeders). An estimate,
and labelled so (it knows connected peers and last-seen only).

### The helper

- Per space: `space = <key> full|rare|off [cap]`, in its config file (`full` is Mirror). `share` stays as the device
  cap. A helper tracks rarity only for spaces in `full` or `rare`, so a 1 GB machine keeps little in memory; **not
  measured**, a perf scenario checks it (below).
- The helper is unchanged otherwise (own identity, no open port, 24/7).

### Tor and I2P identities (spec 030)

No special case: same network, same DHT. The bitmaps go only to members already connected; last-seen stays on the
device. A helper's holdings are as public to a space's members as they are today.

### Partial holding (phase 2)

A device in `Rare` mode may hold **only the rarest groups** of a big file (above a size threshold, to be measured;
256 MB to start) instead of all of it. Rarity is then per group, and a file is "available" when every group has a
seeder, whoever holds it. swarmwire already fetches groups from many peers at once, counts partial seeders and
serves what a download in progress has verified (gated by `allowed`), with a resumable part file; what it needs is a
download that targets chosen groups only and stays a seeder after a restart (to be checked).

- It does not reduce the copies needed: with no overlap, a file split over k holders breaks if any one goes. The
  gain is cheaper replacement of a lost holder and spreading big files over small budgets.
- Only `Rare` mode, only above the threshold; a whole file under it.
- **Erasure coding (RAID-like parity)** is out of scope: it would make the same safety for about 1.4× the storage
  instead of 3 to 5 copies, but parity pieces are new data, so a file is no longer served in place or fetchable by its
  plain hash, and it mostly belongs to hypergraph's circle holders. Revisit when storage cost, not availability, is
  the problem.

## What the Files app gets

`seed.status()` per space: mode, priority, cap and used bytes (pinned, requested, helping others, cache), health,
at-risk list, fetch queue with progress; per file: `pinned`, `held`, `partial`, `seeders`, `priority`; events; and
`setMode`, `setCap`, `setPriority`, `pin`, `unpin`. It reaches pages as `hyper.files.seed` in the API spec (038), not
here. The storage numbers of spec 021 gain a line: "Using 3.2 of 10 GB: pinned, requested, helping others, cache".

## Who does what

- **SwarmFS**: policy and state (modes, caps, priority records, pins, rarity per file, fetch and eviction, link
  mode `chosen`, `status()`), the bitmaps over the space's connections. Requests F14 to F18 in
  `specs/requests-to-swarmfs.md`.
- **Hypergraph**: announce slots for every space by mode, then rarity (hypergraph 032 does this for sites only);
  a way for SwarmFS to say a space's mode. Asked in the later hypergraph spec.
- **swarmwire**: nothing in phase 1; phase 2 asks for the partial store (a seeder that holds some groups and is not
  completed).
- **HyperBrowser engine**: settings storage, the bridge to the shell, power state, the helper's config keys, docs.

## Out of scope

Erasure coding, placeholders, phone and metered detection, per-folder permissions, bandwidth shaping beyond one
upload cap, rewards for seeding, the Files app UI itself (037, 038), circle placement (hypergraph 024).

## Tests

- rarity from bitmaps: a holder not seen for 7 days stops counting; this device is never counted;
- fetch order: priority, then rarest; a file nobody online holds is tried again when a peer connects;
- eviction order, pinned untouched, last-copy protection and its exception;
- caps: the lowest of device and space wins; `minFree` floor; unset limits nothing;
- modes: Browse fetches nothing unasked; Rare stops at the budget; Mirror holds all; battery pauses Rare only;
- a member's critical-everything space can't pass its cap;
- link mode `chosen`: only pinned and opened files placed; `all` as today;
- the helper config (`space = … rare 20GB`), applied on file change;
- Tor identity: same results, nothing new written to the space.

**Perf**: a helper tracking N spaces and M files (memory, CPU, 1 GB machine); bitmap bytes per connect and per
change; time for a newcomer to take a file from 1 to 3 seeders; phase 2: bitmap size for 10 GB files.

## Later specs

1. SwarmFS: seed policy, priority records, pins, rarity, `status()`, link mode `chosen` (phase 1).
2. Hypergraph: announce slots for all spaces by mode.
3. HyperBrowser: engine settings and bridge, helper config, docs, perf.
4. The Files app: 038 (`hyper.files.seed`), 037's states and controls.
5. SwarmFS and swarmwire: partial holding (phase 2): built (swarmwire `groups`, `fetchGroups`, `holders`, `uploadLimit`; SwarmFS
   `lib/partial.js`); see SwarmFS spec 011's notes. Left: topping up a half-taken block, per-block eviction, counting partial
   holders in `seeders`.

## Not checked

The helper's real memory per tracked file (a model gives about 320 bytes per file with 5 devices, 675 with 50, as
a Map of arrays; dense arrays would be 2 bytes per file per device; see SwarmFS 011), whether a restarted partial download is served again (swarmwire keeps a
resume record beside the part file, but nothing reopens it as a seeder). Measured with swarmwire's own `Holdings` class: about **330 bytes per file and
peer** plus the bitfield (8 KB for a 1 GB file): 159 MB for 100,000 files and 5 peers, 1.5 GB with 50 peers. So per-file
`want` for every file is not viable on a helper, which is why phase 1 uses one bitmap per space and swarmwire's
per-group state only for big files. Checked in code: swarmwire's per-group `have` and `holds`; SwarmFS's `held` record, `_evict` and
`transfer.js`; hypergraph's announce ranking (`rank`, `seedRank`: pinned, own, then recent, cap 32, no input for a
mode or rarity, so the hypergraph request in "Who does what" is needed). The 3, 7-day
and 256 MB numbers are starting points to measure, not measured.
