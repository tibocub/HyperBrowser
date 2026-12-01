// Serves the repository folder over http so the Files app (sites/files) opens in any browser, on its mock data:
//   node scripts/files-preview.js [port]   then open http://localhost:<port>/scripts/files-preview.html#files
// Read only, local host only; the page links shell/ui/theme.css because only HyperBrowser injects it.
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.argv[2] ?? 5178)
/** @type {Record<string, string>} */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

http.createServer((req, res) => {
  const file = path.normalize(path.join(ROOT, decodeURIComponent((req.url ?? '/').split(/[?#]/)[0])))
  if (!file.startsWith(ROOT + path.sep) || !/^(sites|shell\/ui|scripts)\//.test(path.relative(ROOT, file).split(path.sep).join('/')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end('not found'); return }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
  fs.createReadStream(file).pipe(res)
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}/scripts/files-preview.html`))
