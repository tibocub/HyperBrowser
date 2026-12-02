# Feature Specification: 039 — Files app on real data, docs, release

**Status**: Building · **Needs**: 037 (UI on a mock, built), 038 (`hyper.files`, built), 032/040 (seed, built)

What is left once the UI and the API exist: wire them, register the app, document it, test it end to end in the real
shell.

- **FR-001** `lib/api.js` uses `hyper.files` when `window.hyper` has it and the mock otherwise (the mock stays for
  the tests and the browser-less preview). Whatever the 038 contract made dead is deleted.
- **FR-002** Register `preset:files` in `scripts/apps.js`; `site.json` has title, description, icon and
  `permissions: ['files']`; bundled with releases like the other presets. As for the IDE, the preset line has no key
  until the owner runs `npm run apps:publish` (a key made in a temporary engine folder would be one nobody can update).
- **FR-003** The app is run in the real shell against real SwarmFS and what breaks is fixed at its cause, each with a
  regression test. What needs SwarmFS or swarmwire is a request (F21+ in `specs/requests-to-swarmfs.md`) and a clear stub.
- **FR-004** User guide in `sites/home` (what a space is, records vs bytes, "Unavailable", "On this device", bin vs
  trash, linked folders, roles and invites, seeding modes and budgets) and the app's Help panel linking to it.
  Developer doc `docs/files.md` (now on the real API) and the index.
- **FR-005** Tests: a Files scenario with two engines (add, fetch with progress, rename, bin and restore, invite, role
  change, conflict copy, seed pin); `npm run perf:files` also measures the real engine (a folder of 10 000, a search
  walk, many progress events); the forum scenarios re-run (the shared theme and engine changed).
- **FR-006** Full suite: typecheck, test, test:bare, test:sandbox, selftest.

## Not in this step

Seeding phase 2 (swarmwire's upload limit, downloads that keep seeding) is another repo's work; the UI shows what
`seed.status` gives and needs no change for it.
