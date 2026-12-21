#!/usr/bin/env node
/* Local-Link server — zero dependency.
 *   1. serves this folder (so phones can open the app from your computer)
 *   2. device discovery: everyone connected to this server sees each other (Server-Sent Events)
 *   3. signaling: forwards WebRTC offers/answers and, as a fallback, relays file chunks
 * Files are never stored. Run:  node server.js   (PORT=8080 node server.js to change the port) */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, 'public');
const MAX_BODY = 1024 * 1024;
const ID_RE = /^[a-f0-9]{16}$/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.md': 'text/plain; charset=utf-8',
};

const peers = new Map(); // id -> { id, name, res }

const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

function broadcastPeers() {
  const all = [...peers.values()].map((p) => ({ id: p.id, name: p.name }));
  peers.forEach((p) => sse(p.res, 'peers', all.filter((x) => x.id !== p.id)));
}

const cleanName = (n) => String(n || 'Unknown').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24) || 'Unknown';

function readJson(req, res, cb) {
  let size = 0; const parts = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) { res.writeHead(413).end(); req.destroy(); } else parts.push(c);
  });
  req.on('end', () => {
    try { cb(JSON.parse(Buffer.concat(parts).toString('utf8'))); }
    catch (e) { res.writeHead(400).end(); }
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  const base = path.basename(file);
  if (!file.startsWith(ROOT + path.sep) || base.startsWith('.') || base === 'server.js' || file.includes('node_modules')) return res.writeHead(404).end('Not found');
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'GET' && url.pathname === '/events') {
    const id = url.searchParams.get('id') || '';
    if (!ID_RE.test(id)) return res.writeHead(400).end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    peers.set(id, { id, name: cleanName(url.searchParams.get('name')), res });
    broadcastPeers();
    req.on('close', () => { if (peers.get(id) && peers.get(id).res === res) { peers.delete(id); broadcastPeers(); } });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/name') {
    return readJson(req, res, (b) => {
      const p = peers.get(b.id);
      if (!p) return res.writeHead(404).end();
      p.name = cleanName(b.name); broadcastPeers(); res.writeHead(204).end();
    });
  }

  if (req.method === 'POST' && url.pathname === '/signal') {
    return readJson(req, res, (b) => {
      const from = peers.get(b.from); const to = peers.get(b.to);
      if (!from || !to || typeof b.msg !== 'object') return res.writeHead(404).end();
      sse(to.res, 'signal', { from: b.from, msg: b.msg });
      res.writeHead(204).end();
    });
  }

  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname);
  res.writeHead(405).end();
});

setInterval(() => peers.forEach((p) => p.res.write(': keep-alive\n\n')), 20000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('\nLocal-Link is running. Open one of these addresses on EVERY device (same Wi-Fi):\n');
  const nets = os.networkInterfaces();
  Object.values(nets).flat().filter((n) => n && n.family === 'IPv4' && !n.internal)
    .forEach((n) => console.log(`   http://${n.address}:${PORT}`));
  console.log(`   http://localhost:${PORT}  (this computer only)\n`);
});
