#!/usr/bin/env node
// Puts HyperDoom's folder together in out/doom: its site files and the WebAssembly build of UZDoom (the uzdoom-wasm repo's
// build-wasm/, or UZDOOM_BUILD), which is too big and too much its own project to live in this repo. No build: nothing staged,
// and apps:publish leaves the app out.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const FROM = process.env.UZDOOM_BUILD || path.join(ROOT, '..', 'uzdoom-wasm', 'build-wasm')
const OUT = path.join(ROOT, 'out', 'doom')
// what the uzdoom-wasm Dockerfile serves: the engine, the PK3s that teach it the IWADs, the MIDI backends
const FILES = ['uzdoom.js', 'uzdoom.wasm', 'uzdoom.data', 'uzdoom-loader.js', 'uzdoom-melt.js', 'uzdoom.pk3', 'game_support.pk3', 'brightmaps.pk3', 'lights.pk3', 'game_widescreen_gfx.pk3']

fs.rmSync(OUT, { recursive: true, force: true })
if (!fs.existsSync(path.join(FROM, 'uzdoom.wasm'))) {
  console.log(`doom: no build in ${FROM} (build uzdoom-wasm, or set UZDOOM_BUILD): HyperDoom is not published`)
  process.exit(0)
}
fs.mkdirSync(OUT, { recursive: true })
for (const f of ['site.json', 'icon.svg']) fs.copyFileSync(path.join(ROOT, 'sites', 'doom', f), path.join(OUT, f))
fs.copyFileSync(path.join(FROM, 'uzdoom.html'), path.join(OUT, 'index.html'))
for (const f of FILES) fs.copyFileSync(path.join(FROM, f), path.join(OUT, f))
for (const d of ['soundfonts', 'fm_banks']) if (fs.existsSync(path.join(FROM, d))) fs.cpSync(path.join(FROM, d), path.join(OUT, d), { recursive: true })
console.log('doom: staged in out/doom')
