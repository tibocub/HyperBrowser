# Documentation

How each part of Hyperscape works, for developers. The big picture is in the [README](../README.md); how to
set up and test is in [CONTRIBUTING.md](../CONTRIBUTING.md). User documentation is the official site,
`sites/home`.

| Doc | What it covers |
|---|---|
| [engine.md](engine.md) | the engine: command line, publishing, the official apps, hosting, devices, names, notifications, circles, contacts, projects |
| [shell.md](shell.md) | the window: tabs, desktop, notifications, Configuration, circles, devices, identities, tray, keys, icons, updates, the IDE's preview |
| [links.md](links.md) | the `hyperscape://` link format, QR codes, and where each kind of link is taken |
| [site-api.md](site-api.md) | writing a site: `site.json`, the sandbox, `window.hyper` and every call a page has |
| [forum.md](forum.md) | the forum app and the official forum |
| [chat.md](chat.md) | Contacts and Chat |
| [files.md](files.md) | the Files app: the adapter's contract (the real `hyper.files` or the mock), structure, virtual scrolling, seeding controls, responsive layout, tests, perf |
| [ide.md](ide.md) | the Hyper IDE: using it, and how it is made |
| [home-site.md](home-site.md) | the official site: building, publishing in Hyperscape and on GitHub Pages |
| [helper.md](helper.md) | the always-on helper for a server |
| [packaging.md](packaging.md) | building, releasing, installing and updating |
| [android.md](android.md) | the Android app: how it is built, run, tested and released |
| [router.md](router.md) | the I2P router: the i2pd addon, its process and supervisor, builds and the Defender scan, soak |

`specs/` holds the design history: one folder per feature, with its spec, plan and decisions. It records how
things were decided; these docs say how they work now.
