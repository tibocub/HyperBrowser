#!/usr/bin/env node
// Puts HyperDoom's folder together in out/doom: its site files and the WebAssembly build of UZDoom, which is too big and too much
// its own project to live in this repo. The build is the files of the uzdoom-wasm repo's `web-bundle` workflow (the release
// `web-latest`, fetched with the gh CLI), or a local build: UZDOOM_BUILD, or ../uzdoom-wasm/build-wasm. Neither: nothing staged,
// and apps:publish leaves the app out.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'tibocub/uzdoom-wasm'
const LOCAL = process.env.UZDOOM_BUILD || path.join(ROOT, '..', 'uzdoom-wasm', 'build-wasm')
const OUT = path.join(ROOT, 'out', 'doom')
// what the uzdoom-wasm Dockerfile serves, from a local build (the bundle already has them under these names)
const FILES = ['uzdoom.js', 'uzdoom.wasm', 'uzdoom.data', 'uzdoom-loader.js', 'uzdoom-melt.js', 'uzdoom.pk3', 'game_support.pk3', 'brightmaps.pk3', 'lights.pk3', 'game_widescreen_gfx.pk3']

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
if (fs.existsSync(path.join(LOCAL, 'uzdoom.wasm'))) {
  fs.copyFileSync(path.join(LOCAL, 'uzdoom.html'), path.join(OUT, 'index.html'))
  for (const f of FILES) fs.copyFileSync(path.join(LOCAL, f), path.join(OUT, f))
  for (const d of ['soundfonts', 'fm_banks']) if (fs.existsSync(path.join(LOCAL, d))) fs.cpSync(path.join(LOCAL, d), path.join(OUT, d), { recursive: true })
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doom-'))
  try {
    execFileSync('gh', ['release', 'download', 'web-latest', '--repo', REPO, '--pattern', 'uzdoom-web.tar.gz', '--dir', tmp, '--clobber'], { stdio: 'pipe' })
    // relative names: GNU tar (Git for Windows) reads `C:` in a path as a host
    fs.mkdirSync(path.join(tmp, 'x'))
    execFileSync('tar', ['-xzf', 'uzdoom-web.tar.gz', '-C', 'x'], { cwd: tmp })
    fs.cpSync(path.join(tmp, 'x'), OUT, { recursive: true })
  } catch (err) {
    fs.rmSync(OUT, { recursive: true, force: true })
    console.log(`doom: no build in ${LOCAL} and none to fetch from ${REPO} (run its "Publish the web bundle" workflow, or build it): HyperDoom is not published`)
    console.log(`doom: ${String(/** @type {{ stderr?: Buffer, message: string }} */ (err).stderr || /** @type {Error} */ (err).message).trim().split('\n')[0]}`)
    process.exit(0)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
for (const f of ['site.json', 'icon.svg']) fs.copyFileSync(path.join(ROOT, 'sites', 'doom', f), path.join(OUT, f))
console.log('doom: staged in out/doom')
