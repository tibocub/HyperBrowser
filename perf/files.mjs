// The Files app on 10 000 mock entries, in a real window (shell/selftest/files.cjs): the first page, every page in
// for an order that needs them all, and how many rows are drawn; then the engine side on real SwarmFS
// (perf/files-engine.mjs: 10 000 entries listed, a fetch with its progress events). Appends to history.jsonl like the other scripts.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync, execSync } from 'child_process'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const ELECTRON = createRequire(import.meta.url)('electron')
const r = spawnSync(ELECTRON, ['shell/selftest/files.cjs'], { cwd: ROOT, encoding: 'utf-8', timeout: 600000 })
const out = (r.stdout || '') + (r.stderr || '')
if (!out.includes('FILES PASS')) {
  console.error(out.split('\n').filter((l) => l.startsWith('FAIL') || l.includes('FILES')).join('\n') || out.slice(-2000))
  process.exit(1)
}
/** @type {Array<[string, string, number, string]>} */
const rows = []
for (const [, name, value, unit] of out.matchAll(/^PERF (\S+) (\d+) (\S+)/gm)) rows.push([name, unit, Number(value), 'electron'])
const eng = spawnSync(process.execPath, ['perf/files-engine.mjs', '--entries', '10000', '--mb', '100'], { cwd: ROOT, encoding: 'utf-8', timeout: 1800000 })
const engOut = (eng.stdout || '') + (eng.stderr || '')
if (eng.status !== 0) { console.error(engOut.slice(-2000)); process.exit(1) }
for (const [, name, value, unit] of engOut.matchAll(/^PERF (\S+) (\d+) (\S+)/gm)) rows.push([name, unit, Number(value), 'node'])
for (const [name, unit, v] of rows) console.log(`${name}: ${v} ${unit}`)

const git = (c) => { try { return execSync('git ' + c, { cwd: HERE }).toString().trim() } catch { return null } }
const now = new Date().toISOString()
const common = {
  date: now, run: now, sha: git('rev-parse HEAD'), dirty: !!git('status --porcelain'), runtime: 'electron', version: process.version,
  machine: { cores: os.cpus().length, cpu: os.cpus()[0].model, ramGB: Math.round(os.totalmem() / 2 ** 30), os: `${process.platform} ${os.release()}` }
}
fs.appendFileSync(path.join(HERE, 'history.jsonl'), rows.map(([scenario, unit, v, runtime]) => JSON.stringify({ ...common, runtime, scenario, size: 10000, unit, better: 'lower', median: v, spread: 0, n: 1, min: v, max: v })).join('\n') + '\n')
