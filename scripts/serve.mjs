#!/usr/bin/env node
// Minimal static file server with HTTP Range support (CheerpJ loads jar files
// with range requests, which `python -m http.server` does not support).
//
// Usage: node scripts/serve.mjs [port] [root]
// The site is served under /cheerpj-mkgmap/ to mimic GitHub Pages project URLs.
import { createServer } from 'node:http';
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = +(process.argv[2] || 8080);
const root = resolve(process.argv[3] || join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const BASE = '/cheerpj-mkgmap/';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.jar': 'application/java-archive',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pbf': 'application/octet-stream',
};

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/' ) { res.writeHead(302, { location: BASE }); return res.end(); }
    if (!path.startsWith(BASE)) { res.writeHead(404); return res.end('not found'); }
    path = normalize(path.slice(BASE.length));
    if (path.startsWith('..')) { res.writeHead(403); return res.end(); }
    let file = join(root, path);
    let st = await stat(file).catch(() => null);
    if (st && st.isDirectory()) { file = join(file, 'index.html'); st = await stat(file).catch(() => null); }
    if (!st) { res.writeHead(404); return res.end('not found'); }
    const headers = { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      let start = range[1] ? +range[1] : st.size - +range[2];
      let end = range[1] && range[2] ? +range[2] : st.size - 1;
      if (!range[1]) end = st.size - 1;
      end = Math.min(end, st.size - 1);
      if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'content-length': st.size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
}).listen(port, () => console.log(`Serving ${root} at http://localhost:${port}${BASE}`));
