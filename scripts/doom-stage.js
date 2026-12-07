#!/usr/bin/env node
// Puts Hyperdoom's folder together in out/doom: the site of the hyperdoom repo (its page and its build of UZDoom, too big and
// too much its own project to live here). From ../hyperdoom/site (its build.sh, which needs Docker), else from the archive its
// "Publish the site" workflow puts on the release `site-latest` (fetched with the gh CLI). Neither: nothing staged, and
// apps:publish leaves the app out.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'tibocub/hyperdoom'
const LOCAL = process.env.HYPERDOOM_SITE || path.join(ROOT, '..', 'hyperdoom', 'site')
const OUT = path.join(ROOT, 'out', 'doom')

fs.rmSync(OUT, { recursive: true, force: true })
if (fs.existsSync(path.join(LOCAL, 'index.html'))) {
  fs.cpSync(LOCAL, OUT, { recursive: true })
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doom-'))
  try {
    execFileSync('gh', ['release', 'download', 'site-latest', '--repo', REPO, '--pattern', 'hyperdoom-site.tar.gz', '--dir', tmp, '--clobber'], { stdio: 'pipe' })
    // relative names: GNU tar (Git for Windows) reads `C:` in a path as a host
    fs.mkdirSync(path.join(tmp, 'x'))
    execFileSync('tar', ['-xzf', 'hyperdoom-site.tar.gz', '-C', 'x'], { cwd: tmp })
    fs.cpSync(path.join(tmp, 'x'), OUT, { recursive: true })
  } catch (err) {
    fs.rmSync(OUT, { recursive: true, force: true })
    console.log(`doom: no site in ${LOCAL} and none to fetch from ${REPO} (build it there, or run its "Publish the site" workflow): Hyperdoom is not published`)
    console.log(`doom: ${String(/** @type {{ stderr?: Buffer, message: string }} */ (err).stderr || /** @type {Error} */ (err).message).trim().split('\n')[0]}`)
    process.exit(0)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
console.log('doom: staged in out/doom')
