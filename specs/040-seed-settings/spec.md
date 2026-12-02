# 040 Seed settings

The engine, shell and helper side of [032](../032-seed-handler/spec.md): the device budget, the mode of each space,
the helper's config, the power state. Needs SwarmFS 011 (seed policy) and hypergraph 036 (seed rank). The Files app's
own controls and `hyper.files.seed` are 037 and 038. Draft: the open points are at the end.

## Decisions

- **One place: SwarmFS.** It keeps each space's mode, cap and priority on this device (`sfs.seed`), so the engine has
  no `seed.json`: it forwards the calls and relays the `seed` event. Nothing in the person's shared settings.
- **The device cap and the circles' `share` stay two budgets for now** (built: the helper's `share` sets both).
  Making circle copies draw on the device cap needs a budget input in hypergraph's holding: a later step.
- **Defaults.** Computer and phone: every space `browse`, no cap set (only `minFree` limits), auto-fetch off. A space of
  the person's own devices only (a linked folder): `mirror`. Official apps, bundled sites and app instances: as
  today (kept). The helper: see below.
- **Engine methods** (the shell only, `site.call` refuses them as it does `circles.*`; the Files app gets them through
  038's permission): `seed.status`, `seed.setMode { space, mode }`, `seed.setCap { space | null, bytes | null }`,
  `seed.setPriority`, `seed.pin`, `seed.unpin`, `seed.status`, with a `seed` event. They forward to SwarmFS.
- **Rank.** The engine computes each space's rank for hypergraph (`hg.setSeedRank`) from its mode and health:
  `mirror` first, then `rare` by lowest health first, `browse` `null`. Recomputed on a mode change and when status
  changes materially (at most once a minute).
- **Power.** The shell tells the engine when the computer is on battery (Electron `powerMonitor`); the engine calls
  `sfs.seed.pause(true)`. Serving goes on. Metered networks wait for a phone app.
- **Storage numbers** (021's wording): the Members and settings windows show "Using 3.2 of 10 GB: pinned, requested,
  helping others, cache" from `seed.status`. The "share full" notification stays: it fires when the device cap is
  reached.
- **No notice on rare fetching** beyond the setting itself: turning `rare` on says, once per space, what it costs
  ("this device will download files nobody asked for, up to X GB, when few others have them").

## The helper

- `share` stays as the **device cap**; `space = <key> full|rare|off [cap]` (repeatable) per space; `full` is `mirror`.
  A circle joined with `join` is `full` unless a `space` line says otherwise (its copies are assigned by hypergraph
  anyway); a site named by `seed` is kept whole as today.
- Applied when the file changes (as `share` is today); an unknown mode or a bad cap is logged and ignored.
- The hourly summary adds, per `rare` or `full` space: mode, held of cap, health, files at risk. `docs/helper.md` says
  so; the helper still opens no port.
- A 1 GB helper tracks rarity only for the spaces in the config. `npm run perf:helper` gains a scenario with
  N spaces and M files (memory and CPU), to set a sensible limit and write it in `docs/helper.md`.

## Tor and I2P identities (030)

Unchanged: `seed.json` is per identity and nothing in it is written to a space.

## Tests

Engine: the settings file round trip; limits of the device cap (`TOO_BIG`), per-space cap never above it; mode change
reaches SwarmFS and the rank; `site.call` refuses `seed.*`; battery pauses `rare` only. Helper: the config lines,
applied on change, a bad line ignored, the summary line. The sandbox check of the settings window numbers.

## Docs and perf

`docs/engine.md` (methods, `seed.json`), `docs/helper.md` (config table, summary), `docs/` storage numbers; the
`perf:helper` scenario above.

## Decided

- A helper's `space =` line without a mode is `rare`; a joined circle is `full`. Wanted seeders 3 (critical 5, low 1),
  7 days, to tune after measuring. `rare` needs a cap (smaller of 5 GB and 10% of free disk suggested). Mode names in
  the UI: "Keep everything", "Help when rare", "Only what I open". Priority is set by editors and above. No upload
  cap by default.

## Built

First step: `engine/seed.js` (`seed.*`, the `seed` event, the rank for hypergraph), the shell's battery state, the helper's
`space` lines and its summary, docs, `test/seed.test.js`.

Second step: `seed.setWanted` and `seed.setUploadLimit` (SwarmFS's wanted seeders per space and upload limit), the helper's
`upload = <MB/s>`; SwarmFS holds big files in part in `rare` mode and counts the circle copies in the device cap
(SwarmFS 011 phase 2), and hypergraph frees the slot of a `null`-ranked space when its use ends. The ranks logic is
tested with a stand-in SwarmFS (`rank` follows `status`, forgets a space no longer tracked).

**Not built**: the storage-numbers line in the windows and the notice when `rare` is turned on (the Files app's controls,
037/038), `files.seed.*` for the Files app (038), a perf scenario for the helper's memory with many tracked files (the
engine adds nothing per file to SwarmFS's own, measured in its `seed` perf scenario: about 12 bytes per file with 5 devices;
the helper's `space` lines have no real two-engine test with a big files space).
