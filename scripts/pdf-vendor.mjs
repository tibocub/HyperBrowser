#!/usr/bin/env node
// PDF.js (Apache-2.0), copied once and committed: the Files app loads nothing from outside its folder.
// Installs the pinned version into a temp folder and copies what the viewer loads. Run: node scripts/pdf-vendor.mjs
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'sites', 'files', 'vendor', 'pdf')
const VERSION = '6.5.438'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-vendor-'))
fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'pdf-vendor', private: true, dependencies: { 'pdfjs-dist': VERSION } }))
execSync('npm install --no-audit --no-fund', { cwd: tmp, stdio: 'inherit' })
const src = path.join(tmp, 'node_modules', 'pdfjs-dist')

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const copy = (/** @type {string} */ from, /** @type {string} */ to) => fs.cpSync(path.join(src, from), path.join(OUT, to), { recursive: true })
copy('build/pdf.min.mjs', 'pdf.min.mjs')
copy('build/pdf.worker.min.mjs', 'pdf.worker.min.mjs')
copy('web/pdf_viewer.mjs', 'pdf_viewer.mjs')
copy('web/pdf_viewer.css', 'pdf_viewer.css')
copy('web/images', 'images') // the annotation editor's buttons and cursors
copy('cmaps', 'cmaps') // fonts of Chinese, Japanese and Korean files
copy('standard_fonts', 'standard_fonts') // the fonts a file names without holding
copy('wasm', 'wasm') // JPEG 2000, JBIG2, colour profiles
copy('iccs', 'iccs')
copy('LICENSE', 'LICENSE')
fs.writeFileSync(path.join(OUT, 'VERSION'), VERSION + '\n')
// the bundles are untyped here: the page's types stop at their edge
for (const [file, name] of [['pdf.min', 'lib'], ['pdf_viewer', 'web']]) fs.writeFileSync(path.join(OUT, file + '.d.mts'), `// PDF.js, untyped here.\ndeclare const ${name}: any\nexport = ${name}\n`)
let total = 0
for (const f of fs.readdirSync(OUT, { recursive: true, withFileTypes: true })) if (f.isFile()) total += fs.statSync(path.join(f.parentPath, f.name)).size
console.log('pdfjs-dist', VERSION, Math.round(total / 1024) + ' KiB in', OUT)
try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { console.log('left ' + tmp + ': delete it') }
