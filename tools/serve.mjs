import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const manifest = JSON.parse(fs.readFileSync('build/build-web-manifest.json', 'utf8'));
if (manifest.status !== 'built') throw Error('Latest Web build did not succeed');

const root = path.resolve(manifest.output);
const port = Number(process.env.PORT || 7457);
const mime = {
 '.html': 'text/html; charset=utf-8',
 '.js': 'text/javascript; charset=utf-8',
 '.json': 'application/json; charset=utf-8',
 '.css': 'text/css; charset=utf-8',
 '.png': 'image/png',
 '.jpg': 'image/jpeg',
 '.jpeg': 'image/jpeg',
 '.wav': 'audio/wav',
 '.mp3': 'audio/mpeg',
 '.wasm': 'application/wasm',
 '.svg': 'image/svg+xml',
 '.ico': 'image/x-icon',
};

http.createServer((req, res) => {
 try {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
  const full = path.resolve(root, relative || 'index.html');
  if (full !== root && !full.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); return res.end('File not found'); }
  res.writeHead(200, {
   'Content-Type': mime[path.extname(full)] || 'application/octet-stream',
   'Cache-Control': 'no-store',
   'Content-Length': fs.statSync(full).size,
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).pipe(res);
 } catch {
  res.writeHead(400);
  res.end('Bad request');
 }
}).listen(port, '0.0.0.0', () => {
 console.log('Serving Paid Loafing build:', root);
 for (const list of Object.values(os.networkInterfaces())) {
  for (const a of list || []) {
   if (a.family === 'IPv4' && !a.internal) console.log(`Phone URL: http://${a.address}:${port}/`);
  }
 }
});
