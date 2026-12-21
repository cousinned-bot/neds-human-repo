// Minimal static file server for the editor (no dependencies).
//   node tools/serve.mjs [--port 8460]      (or set CC_PORT; --port wins; default 8460)
// Also exported for the test runner: startServer(port) -> { server, port, url }.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary',
  '.png': 'image/png', '.css': 'text/css; charset=utf-8',
};

export function startServer(port = 0) {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
    catch { res.writeHead(400).end(); return; }
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root + path.sep) || !/^\/(?:index\.html$|performance\.html$|(?:src|assets|vendor|tests)\/)/.test(rel) || /[\\:\0]/.test(rel) || rel.split('/').some(s => s.startsWith('.'))) {
      res.writeHead(403).end('forbidden');
      return;
    }
    try { if (fs.realpathSync.native(file) !== file || !fs.statSync(file).isFile()) throw Error(); }
    catch { res.writeHead(404).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, {
        'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      resolve({ server, port: p, url: `http://127.0.0.1:${p}/` });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : (Number(process.env.CC_PORT) || 8460);
  startServer(port).then(({ url }) => console.log(`Character Creator editor: ${url}`));
}
