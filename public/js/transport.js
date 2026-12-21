/* Local-Link — transport layer.
 *
 * The UI only talks to `LocalLink.transport` (a router). Underneath:
 *
 *  Mesh      one transfer protocol (offer / accept / chunk / ack / end / done / cancel), independent of the road it travels:
 *   ├ same-browser road: BroadcastChannel, finds other Local-Link windows of this browser (works with or without a server)
 *   └ network road:      needs `node server.js` (see README). The server lists devices and forwards signaling.
 *                          Data goes device-to-device through a WebRTC data channel when possible,
 *                          and falls back to the server relay when the Wi-Fi blocks direct connections.
 *  Demo      optional sample devices (`demo: true`); sending to them is only simulated.
 *
 * Contract a transport exposes to the UI:
 *   start() · devices() · onDevices(fn) · discover({signal}) · send(file, device, {onProgress, signal}) · isSimulated(device)
 *   notice (string shown in the banner) · modeLabel() · route(deviceId)
 * Incoming files are announced on the bus as `incoming:offer` (see js/incoming.js).
 * Not done yet: end-to-end encryption (crypto.js), QR pairing (qr.js).
 */
(function (LL) {
  'use strict';
  const { bus, rid } = LL.util;

  const CHUNK = { local: 512 * 1024, rtc: 128 * 1024, relay: 192 * 1024 };
  const OFFER_TIMEOUT = 60000;
  const STALL_TIMEOUT = 15000;
  const PING_EVERY = 4000;
  const PEER_TTL = 12000;

  const abortError = () => new DOMException('Aborted', 'AbortError');
  const timeout = (ms) => new Promise((res) => setTimeout(res, ms, 'timeout'));
  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(abortError());
      const onAbort = () => { clearTimeout(t); reject(abortError()); };
      const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  const toB64 = (buf) => {
    const u = new Uint8Array(buf); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromB64 = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };

  const selfId = rid();
  const myName = () => LL.settings.get('name');

  /* ===================== Mesh: protocol + peers ===================== */
  const sessions = new Map(); // transfer id -> handler(message)
  const subs = new Set();
  const notify = () => subs.forEach((fn) => fn());

  /* ---- road 1: BroadcastChannel (same browser) ---- */
  const BC = (() => {
    const supported = typeof BroadcastChannel !== 'undefined';
    const peers = new Map();
    let ch = null;
    const post = (msg) => { if (ch) ch.postMessage({ v: 1, ...msg }); };
    const hello = () => post({ t: 'hello', id: selfId, name: myName() });
    const ping = () => post({ t: 'ping', id: selfId });

    function touch(id, name) {
      const p = peers.get(id);
      if (!p) { if (name === undefined) return false; peers.set(id, { id, name, seen: Date.now() }); return true; }
      p.seen = Date.now();
      if (name !== undefined && name !== p.name) { p.name = name; return true; }
      return false;
    }

    function start() {
      if (!supported || ch) return;
      ch = new BroadcastChannel('locallink');
      ch.onmessage = (e) => {
        const m = e.data;
        if (!m || m.v !== 1 || m.id === selfId) return;
        if (m.t === 'hello') { if (touch(m.id, String(m.name || 'Unknown').slice(0, 24))) notify(); }
        else if (m.t === 'ping') { touch(m.id); hello(); }
        else if (m.t === 'bye') { if (peers.delete(m.id)) notify(); }
        else dispatch(m);
      };
      window.addEventListener('pagehide', () => post({ t: 'bye', id: selfId }));
      hello(); ping();
      setInterval(() => {
        ping();
        let changed = false;
        peers.forEach((p, id) => { if (Date.now() - p.seen > PEER_TTL) { peers.delete(id); changed = true; } });
        if (changed) notify();
      }, PING_EVERY);
      bus.on('settings:changed', ({ changed }) => { if (changed.includes('name')) hello(); });
    }
    return { start, ping, post, peers, supported };
  })();

  /* ---- road 2: server + WebRTC (needs `node server.js`) ---- */
  const Net = (() => {
    const links = new Map(); // peer id -> { pc, dc, open, initiator }
    let es = null; let status = 'off'; let peers = [];
    const canRtc = typeof RTCPeerConnection !== 'undefined';

    const setStatus = (s) => { if (s !== status) { status = s; bus.emit('transport:status', s); } };

    function start() {
      if (location.protocol === 'file:' || typeof EventSource === 'undefined') return;
      setStatus('connecting');
      es = new EventSource(`events?id=${selfId}&name=${encodeURIComponent(myName())}`);
      es.onopen = () => setStatus('online');
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) { setStatus('off'); setPeers([]); } else setStatus('connecting');
      };
      es.addEventListener('peers', (e) => setPeers(JSON.parse(e.data)));
      es.addEventListener('signal', (e) => onSignal(JSON.parse(e.data)));
      bus.on('settings:changed', ({ changed }) => {
        if (changed.includes('name') && status === 'online') postJson('name', { id: selfId, name: myName() });
      });
    }

    function setPeers(list) {
      peers = list.map((p) => ({ id: String(p.id), name: String(p.name || 'Unknown').slice(0, 24) }));
      const ids = new Set(peers.map((p) => p.id));
      links.forEach((_, id) => { if (!ids.has(id)) drop(id); });
      // The device with the smaller id opens the direct link (avoids both sides offering at once)
      if (canRtc) peers.forEach((p) => { if (!links.has(p.id) && selfId < p.id) connect(p.id); });
      notify();
    }

    const postJson = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    const signal = (to, msg) => postJson('signal', { from: selfId, to, msg });

    /* WebRTC link */
    function makeLink(peerId, initiator) {
      drop(peerId);
      const l = { pc: new RTCPeerConnection({ iceServers: [] }), dc: null, open: false, initiator, queue: [] };
      links.set(peerId, l);
      l.pc.onicecandidate = (e) => { if (e.candidate) signal(peerId, { t: 'rtc-ice', c: e.candidate }); };
      l.pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(l.pc.connectionState)) drop(peerId); };
      l.pc.ondatachannel = (e) => attach(peerId, l, e.channel);
      return l;
    }

    function attach(peerId, l, dc) {
      dc.binaryType = 'arraybuffer';
      dc.onopen = () => { l.dc = dc; l.open = true; };
      dc.onclose = () => { l.open = false; };
      dc.onmessage = (e) => {
        if (typeof e.data === 'string') return dispatch(JSON.parse(e.data));
        const head = new Uint8Array(e.data, 0, 16);
        dispatch({ v: 1, t: 'chunk', to: selfId, tid: String.fromCharCode.apply(null, head), data: e.data.slice(16) });
      };
    }

    async function connect(peerId) {
      const l = makeLink(peerId, true);
      attach(peerId, l, l.pc.createDataChannel('locallink'));
      try {
        await l.pc.setLocalDescription(await l.pc.createOffer());
        signal(peerId, { t: 'rtc-offer', sdp: l.pc.localDescription });
      } catch (e) { drop(peerId); }
    }

    async function onSignal({ from, msg }) {
      if (!msg || typeof msg.t !== 'string') return;
      if (!msg.t.startsWith('rtc-')) { if (msg.t === 'chunk' && typeof msg.data === 'string') msg.data = fromB64(msg.data); return dispatch(msg); }
      if (!canRtc) return;
      try {
        if (msg.t === 'rtc-offer') {
          const l = makeLink(from, false);
          await l.pc.setRemoteDescription(msg.sdp);
          l.queue.forEach((c) => l.pc.addIceCandidate(c).catch(() => {})); l.queue = [];
          await l.pc.setLocalDescription(await l.pc.createAnswer());
          signal(from, { t: 'rtc-answer', sdp: l.pc.localDescription });
        } else {
          const l = links.get(from); if (!l) return;
          if (msg.t === 'rtc-answer') {
            await l.pc.setRemoteDescription(msg.sdp);
            l.queue.forEach((c) => l.pc.addIceCandidate(c).catch(() => {})); l.queue = [];
          } else if (msg.t === 'rtc-ice') {
            if (l.pc.remoteDescription) l.pc.addIceCandidate(msg.c).catch(() => {}); else l.queue.push(msg.c);
          }
        }
      } catch (e) { drop(from); }
    }

    function drop(peerId) {
      const l = links.get(peerId); if (!l) return;
      links.delete(peerId);
      try { l.pc.close(); } catch (e) { /* already closed */ }
    }

    const isDirect = (id) => { const l = links.get(id); return !!(l && l.open && l.dc && l.dc.readyState === 'open'); };

    function post(to, msg) {
      if (isDirect(to)) {
        const dc = links.get(to).dc;
        if (msg.t === 'chunk') {
          const frame = new Uint8Array(16 + msg.data.byteLength);
          for (let i = 0; i < 16; i++) frame[i] = msg.tid.charCodeAt(i);
          frame.set(new Uint8Array(msg.data), 16);
          dc.send(frame);
        } else dc.send(JSON.stringify(msg));
        return;
      }
      signal(to, msg.t === 'chunk' ? { ...msg, data: toB64(msg.data) } : msg);
    }

    return { start, post, isDirect, peers: () => peers, status: () => status };
  })();

  /* ---- shared helpers ---- */
  function list() {
    const map = new Map();
    Net.peers().forEach((p) => map.set(p.id, { id: p.id, name: p.name, status: 'available' }));
    BC.peers.forEach((p) => map.set(p.id, { id: p.id, name: p.name, status: 'available' }));
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  const roadOf = (id) => (BC.peers.has(id) ? 'local' : 'net');
  function post(to, msg) {
    const full = { ...msg, to };
    if (roadOf(to) === 'local') BC.post(full); else Net.post(to, { v: 1, from: selfId, ...full });
  }
  const chunkSize = (to) => (roadOf(to) === 'local' ? CHUNK.local : Net.isDirect(to) ? CHUNK.rtc : CHUNK.relay);

  /** Incoming protocol message (from any road). */
  function dispatch(m) {
    if (!m || m.to !== selfId) return;
    if (m.t === 'offer') return receive(m);
    const handler = sessions.get(m.tid);
    if (handler) handler(m);
  }

  /* ---- sending ---- */
  function sendFile(file, device, { onProgress = () => {}, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(abortError());
      const tid = rid();
      let settled = false; let offerTimer; let waitAck = null;

      const cleanup = () => { clearTimeout(offerTimer); sessions.delete(tid); if (signal) signal.removeEventListener('abort', onAbort); };
      const fail = (err) => { if (settled) return; settled = true; cleanup(); reject(err); };
      const finish = () => { if (settled) return; settled = true; cleanup(); onProgress(100); resolve(); };
      const onAbort = () => { post(device.id, { t: 'cancel', tid }); fail(abortError()); };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      sessions.set(tid, (m) => {
        if (m.t === 'accept') stream();
        else if (m.t === 'decline') fail(new Error(`${device.name} declined the file`));
        else if (m.t === 'cancel') fail(new Error(`${device.name} canceled the transfer`));
        else if (m.t === 'ack' && waitAck) waitAck();
        else if (m.t === 'done') finish();
      });

      offerTimer = setTimeout(() => fail(new Error(`${device.name} did not respond`)), OFFER_TIMEOUT);
      post(device.id, { t: 'offer', tid, from: selfId, fromName: myName(), name: file.name, size: file.size, mime: file.type });

      async function stream() {
        clearTimeout(offerTimer);
        try {
          let offset = 0;
          while (offset < file.size) {
            if (settled) return;
            const data = await file.slice(offset, offset + chunkSize(device.id)).arrayBuffer();
            const acked = new Promise((res) => { waitAck = () => res('ack'); });
            post(device.id, { t: 'chunk', tid, data });
            if ((await Promise.race([acked, timeout(STALL_TIMEOUT)])) === 'timeout') throw new Error(`Lost connection to ${device.name}`);
            offset += data.byteLength;
            onProgress(Math.min(99, Math.floor((offset / file.size) * 100)));
          }
          if (settled) return;
          post(device.id, { t: 'end', tid });
          offerTimer = setTimeout(() => fail(new Error(`${device.name} did not confirm reception`)), STALL_TIMEOUT);
        } catch (err) { fail(err); }
      }
    });
  }

  /* ---- receiving: announces an offer object on the bus ---- */
  function receive(m) {
    const tid = m.tid; const chunks = []; let got = 0; let closed = false;
    const offer = {
      id: tid,
      from: { id: m.from, name: String(m.fromName || 'Unknown').slice(0, 24) },
      name: String(m.name || 'file').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'file',
      size: Math.max(0, Number(m.size) || 0),
      mime: String(m.mime || ''),
      hooks: {},
      accept() { sessions.set(tid, onData); post(m.from, { t: 'accept', tid }); },
      decline() { post(m.from, { t: 'decline', tid }); close(); },
      cancel() { post(m.from, { t: 'cancel', tid }); close(); chunks.length = 0; },
    };
    const hook = (name, ...args) => { if (offer.hooks[name]) offer.hooks[name](...args); };
    const close = () => { closed = true; sessions.delete(tid); };

    function onData(x) {
      if (closed) return;
      if (x.t === 'chunk') {
        chunks.push(x.data); got += x.data.byteLength;
        post(m.from, { t: 'ack', tid });
        hook('progress', offer.size ? Math.min(100, Math.round((got / offer.size) * 100)) : 0);
      } else if (x.t === 'end') {
        close();
        if (got !== offer.size) { post(m.from, { t: 'cancel', tid }); hook('error', new Error('Received file is incomplete')); return; }
        post(m.from, { t: 'done', tid });
        hook('complete', new Blob(chunks, { type: offer.mime }));
      } else if (x.t === 'cancel') { close(); chunks.length = 0; hook('canceled'); }
    }
    // Before accepting, only a cancel from the sender matters (timeout or abort)
    sessions.set(tid, (x) => { if (x.t === 'cancel') { close(); hook('canceled'); } });
    bus.emit('incoming:offer', offer);
  }

  /* ===================== Demo (simulated) ===================== */
  const DEMO_DEVICES = [
    { id: 'demo-robin', name: 'Robin', status: 'available', demo: true },
    { id: 'demo-bear', name: 'Bear', status: 'available', demo: true },
    { id: 'demo-strauss', name: 'Strauss', status: 'available', demo: true },
  ];

  function demoSend(file, device, { onProgress = () => {}, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(abortError());
      const duration = Math.min(4500, 1400 + (file.size / 1048576) * 40);
      const start = performance.now();
      const onAbort = () => { stop(); reject(abortError()); };
      const stop = () => { clearInterval(timer); if (signal) signal.removeEventListener('abort', onAbort); };
      const timer = setInterval(() => {
        const t = Math.min(1, (performance.now() - start) / duration);
        onProgress(Math.round((1 - Math.pow(1 - t, 1.6)) * 100));
        if (t >= 1) { stop(); resolve(); }
      }, 80);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /* ===================== Router exposed to the UI ===================== */
  const subscribers = new Set();
  const Router = {
    id: 'mesh',
    capabilities: { discovery: 'server', p2p: typeof RTCPeerConnection !== 'undefined', qr: false, encryption: false },

    get notice() {
      const s = Net.status();
      if (s === 'online') return '';
      if (s === 'connecting') return 'Connecting to the Local-Link server…';
      return 'Only windows of this browser are visible. To find other devices, run “node server.js” on a computer and open the address it prints on each device.';
    },
    modeLabel() {
      const s = Net.status();
      return s === 'online' ? 'Network · server connected' : s === 'connecting' ? 'Connecting to server…' : 'Local · windows of this browser';
    },

    start() {
      BC.start(); Net.start();
      subs.add(() => subscribers.forEach((fn) => fn(Router.devices())));
    },
    devices() { return [...list(), ...(LL.settings.get('demoDevices') ? DEMO_DEVICES.map((d) => ({ ...d })) : [])]; },
    onDevices(fn) { subscribers.add(fn); },
    async discover({ signal } = {}) { BC.ping(); await sleep(600, signal); return Router.devices(); },
    isSimulated: (device) => !!(device && device.demo),
    /** 'local' | 'direct' (WebRTC) | 'relay' (through the server) — handy for debugging. */
    route: (id) => (roadOf(id) === 'local' ? 'local' : Net.isDirect(id) ? 'direct' : 'relay'),
    send(file, device, opts) { return device.demo ? demoSend(file, device, opts) : sendFile(file, device, opts); },
  };

  LL.transport = Router;
})(window.LocalLink = window.LocalLink || {});
