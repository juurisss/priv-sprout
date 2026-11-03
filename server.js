'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Dependency-free static server for a local-first app and Termux on Android.
const ROOT = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon'
};

http.createServer((request, response) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname); }
  catch { response.writeHead(400).end('Bad request'); return; }
  if (pathname === '/') pathname = '/index.html';
  const filename = path.resolve(ROOT, `.${pathname}`);
  if (!filename.startsWith(ROOT + path.sep) && filename !== path.join(ROOT, 'index.html')) {
    response.writeHead(403).end('Forbidden'); return;
  }
  fs.stat(filename, (error, stat) => {
    if (error || !stat.isFile()) { response.writeHead(404).end('Not found'); return; }
    response.writeHead(200, {
      'Content-Type': TYPES[path.extname(filename).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': ['index.html', 'sw.js'].includes(path.basename(filename)) ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    fs.createReadStream(filename).pipe(response);
  });
}).listen(PORT, HOST, () => {
  console.log(`Sprout is ready at http://localhost:${PORT}`);
  console.log('Your task list and progress are saved on this device.');
});
