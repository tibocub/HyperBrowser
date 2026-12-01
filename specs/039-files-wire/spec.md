# Feature Specification: 039 — Files app on real data, docs, release

**Status**: Draft · **Needs**: 037, 038

- **FR-001** `lib/api.js` swaps the mock for `hyper.files`; the mock stays for the tests and the browser-less
  preview (`window.hyper` is undefined outside HyperBrowser).
- **FR-002** Register `preset:files` in `scripts/apps.js`; description in `site.json`; `npm run apps:publish`;
  bundled with releases like the other presets.
- **FR-003** User guide in `sites/home` (what a space is, records vs bytes, "Unavailable", bin vs trash, linked
  folders, roles, invites) and the app's Help panel text linking to it. Developer doc `docs/files.md` + index.
- **FR-004** Forum scenario tests re-run (the shared theme and engine changed), a Files scenario test (two
  instances: add, fetch with progress, rename, bin and restore, invite, role change, conflict copy), perf scenario
  `npm run perf:files` (list of 10 000, search walk, many progress events).
- **FR-005** Full suite: typecheck, test, test:bare, test:sandbox, selftest.
