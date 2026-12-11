// The folder suite on Chromium itself: what the phone's showDirectoryPicker is held to (test/dirs.test.js runs it on that).
import test from 'brittle'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import path from 'path'

const ELECTRON = createRequire(import.meta.url)('electron')
const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'dirs-electron-main.cjs')

test('Chromium passes the folder suite', { timeout: 90000 }, (t) => {
  const r = spawnSync(ELECTRON, ['--no-sandbox', MAIN], { encoding: 'utf-8', timeout: 80000 })
  const lines = (r.stdout + r.stderr).split('\n')
  const fails = lines.filter((l) => l.startsWith('FAIL '))
  t.is(fails.length, 0, fails.join('; '))
  t.ok(lines.some((l) => /^DONE \d+/.test(l)), 'it ran to the end: ' + r.stderr.slice(0, 300))
  t.ok(lines.filter((l) => l.startsWith('PASS ')).length > 30)
})
