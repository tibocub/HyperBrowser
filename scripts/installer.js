#!/usr/bin/env node
// npm run installer: out/dist/Hyperscape-Windows.exe from out/dist/win-unpacked (run `npm run build` first; build.js calls this).
// Needs Inno Setup 6 (ISCC.exe): winget install JRSoftware.InnoSetup, or choco install innosetup. ISCC=<path> to name it.

import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/** @returns {string | null} */
export function findIscc () {
  const env = process.env
  const places = [env.ISCC, ...['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].flatMap((v) => env[v] ? [path.join(env[v], 'Inno Setup 6', 'ISCC.exe'), path.join(env[v], 'Programs', 'Inno Setup 6', 'ISCC.exe')] : [])]
  return places.find((p) => p && fs.existsSync(p)) ?? null
}

/** @param {string} out the build's out folder @param {string} version @returns {string} the exe made */
export function makeInstaller (out, version) {
  const iscc = findIscc()
  if (!iscc) throw new Error('no Inno Setup 6 (ISCC.exe): winget install JRSoftware.InnoSetup')
  const source = path.join(out, 'dist', 'win-unpacked')
  if (!fs.existsSync(path.join(source, 'Hyperscape.exe'))) throw new Error('no ' + source + ': run npm run build first')
  execFileSync(iscc, ['/Q', '/DVersion=' + version, '/DSource=' + source, '/DOutput=' + path.join(out, 'dist'), path.join(ROOT, 'scripts', 'installer.iss')], { stdio: 'inherit' })
  return path.join(out, 'dist', 'Hyperscape-Windows.exe')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))
  console.log('made ' + makeInstaller(path.join(ROOT, 'out'), pkg.version))
}
