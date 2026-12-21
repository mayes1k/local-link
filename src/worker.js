// Version Cloudflare de server.js : mêmes routes (/events, /name, /signal).
import { DurableObject } from 'cloudflare:workers';

const ID_RE = /^[a-f0-9]{16}$/;
const MAX_BODY = 1024 * 1024;
const enc = new TextEncoder();
const cleanName = (n) => String(n || 'Unknown').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24) || 'Unknown';

// Une "salle" par réseau : seuls les appareils derrière la même connexion se voient.
function roomKey(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!ip.includes(':')) return ip;
  // IPv6 : on garde le préfixe /64, commun aux appareils d'un même réseau
  const [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return full.slice(0, 4).join(':');
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (['/events', '/name', '/signal'].includes(pathname)) {
      return env.ROOM.get(env.ROOM.idFromName(roomKey(request))).fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

export class Room extends DurableObject {
  peers = new Map(); // id -> { id, name, ctrl }
  timer = null;

  send(peer, text) {
    try { peer.ctrl.enqueue(enc.encode(text)); } catch { this.remove(peer); }
  }

  sse(peer, event, data) {
    this.send(peer, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  broadcast() {
    const all = [...this.peers.values()].map(({ id, name }) => ({ id, name }));
    this.peers.forEach((p) => this.sse(p, 'peers', all.filter((x) => x.id !== p.id)));
  }

  remove(peer) {
    if (this.peers.get(peer.id) !== peer) return;
    this.peers.delete(peer.id);
    try { peer.ctrl.close(); } catch {}
    if (!this.peers.size) { clearInterval(this.timer); this.timer = null; }
    this.broadcast();
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/events') {
      const id = url.searchParams.get('id') || '';
      if (!ID_RE.test(id)) return new Response(null, { status: 400 });
      const peer = { id, name: cleanName(url.searchParams.get('name')), ctrl: null };
      const stream = new ReadableStream({
        start: (ctrl) => { peer.ctrl = ctrl; },
        cancel: () => this.remove(peer),
      });
      const old = this.peers.get(id);
      if (old) this.remove(old);
      this.peers.set(id, peer);
      request.signal.addEventListener('abort', () => this.remove(peer));
      this.send(peer, 'retry: 2000\n\n');
      this.broadcast();
      this.timer ??= setInterval(() => this.peers.forEach((p) => this.send(p, ': keep-alive\n\n')), 20000);
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
    }

    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const raw = await request.arrayBuffer();
    if (raw.byteLength > MAX_BODY) return new Response(null, { status: 413 });
    let b;
    try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null, { status: 400 }); }

    if (url.pathname === '/name') {
      const p = this.peers.get(b?.id);
      if (!p) return new Response(null, { status: 404 });
      p.name = cleanName(b.name);
      this.broadcast();
    } else {
      const to = this.peers.get(b?.to);
      if (!this.peers.has(b?.from) || !to || typeof b.msg !== 'object') return new Response(null, { status: 404 });
      this.sse(to, 'signal', { from: b.from, msg: b.msg });
    }
    return new Response(null, { status: 204 });
  }
}
