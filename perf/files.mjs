// The Files app on 10 000 mock entries, in a real window (shell/selftest/files.cjs): the first page, every page in
// for an order that needs them all, and how many rows are drawn. Appends to history.jsonl like the other scripts.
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
const rows = []
for (const [, name, value, unit] of out.matchAll(/^PERF (\S+) (\d+) (\S+)/gm)) rows.push([name, unit, Number(value)])
for (const [name, unit, v] of rows) console.log(`${name}: ${v} ${unit}`)

const git = (c) => { try { return execSync('git ' + c, { cwd: HERE }).toString().trim() } catch { return null } }
const now = new Date().toISOString()
const common = {
  date: now, run: now, sha: git('rev-parse HEAD'), dirty: !!git('status --porcelain'), runtime: 'electron', version: process.version,
  machine: { cores: os.cpus().length, cpu: os.cpus()[0].model, ramGB: Math.round(os.totalmem() / 2 ** 30), os: `${process.platform} ${os.release()}` }
}
fs.appendFileSync(path.join(HERE, 'history.jsonl'), rows.map(([scenario, unit, v]) => JSON.stringify({ ...common, scenario, size: 10000, unit, better: 'lower', median: v, spread: 0, n: 1, min: v, max: v })).join('\n') + '\n')
