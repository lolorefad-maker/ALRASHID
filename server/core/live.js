// Live updates over WebSocket (no dependency). The socket only ever says "something changed" plus a tiny hint —
// the screen then asks the normal API, so permissions and privacy stay in one place.
//   staff:  the session cookie is checked when the socket opens and again every 30 seconds
//   tablet: the first message must carry the tablet key ({"k":"kio_…"}) — never in the address, addresses end up in logs
import crypto from 'node:crypto';
import { sessionUser, parseCookies, canBranch, can } from './auth.js';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Set(); // { sock, kind: 'staff'|'kiosk'|null, branch, token, alive }
let kioskAuth = () => null;
export const setKioskAuth = (fn) => { kioskAuth = fn; };

function frame(op, payload = Buffer.alloc(0)) {
  const n = payload.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
  return Buffer.concat([h, payload]);
}
const sendTo = (c, obj) => { try { if (!c.sock.destroyed && c.sock.writableLength < 1e6) c.sock.write(frame(1, Buffer.from(JSON.stringify(obj)))); } catch {} };
function drop(c) { clients.delete(c); clearTimeout(c.authTimer); try { c.sock.destroy(); } catch {} }

/** tell every screen of a branch. staffOnly: hints that must not reach the public tablet */
export function broadcast(branch, msg, { staffOnly = false } = {}) {
  for (const c of clients) if (c.kind && c.branch === Number(branch) && !(staffOnly && c.kind !== 'staff')) sendTo(c, msg);
}
const pending = new Map();
/** "the list changed" — several changes in the same moment become one message */
export function changed(branch) {
  if (!branch || pending.has(branch)) return;
  pending.set(branch, setTimeout(() => { pending.delete(branch); broadcast(branch, { t: 'changed' }); }, 120));
}
export const liveCount = (branch, kind) => [...clients].filter((c) => c.branch === Number(branch) && c.kind === kind).length;
/** close the sockets of a tablet whose key was cancelled */
export function dropKiosk(id) { for (const c of [...clients]) if (c.kioskId === id) drop(c); }

function onMessage(c, text) {
  if (c.kind) return; // nothing to say after the hello
  let m; try { m = JSON.parse(text); } catch { return drop(c); }
  const d = kioskAuth(String(m?.k || ''), c.ip);
  if (!d || d.kind === 'qr') return drop(c); // phones that scanned the printed code ask every few seconds instead of holding a socket
  Object.assign(c, { kind: 'kiosk', branch: d.branch_id, kioskId: d.id });
  clearTimeout(c.authTimer);
  sendTo(c, { t: 'hello' });
}

export function attachLive(server, clientIp) {
  server.on('upgrade', (req, sock) => {
    sock.on('error', () => {});
    const deny = (code) => { sock.end(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); };
    try {
      const url = new URL(String(req.url).replace(/^\/{2,}/, '/'), 'http://localhost');
      const key = req.headers['sec-websocket-key'];
      if (url.pathname !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') return deny('404 Not Found');
      const origin = req.headers.origin; // another website must not open a socket with the visitor's cookie
      if (origin && new URL(origin).host !== req.headers.host) return deny('403 Forbidden');
      if (clients.size > 500) return deny('503 Busy');
      const c = { sock, kind: null, branch: null, alive: true, ip: clientIp(req), buf: Buffer.alloc(0) };
      if (url.searchParams.get('as') !== 'kiosk') {
        c.token = parseCookies(req).rs_session;
        const user = sessionUser(c.token), branch = Number(url.searchParams.get('branch')) || 0;
        if (!user || !branch || !canBranch(user, branch) || !can(user, 'visits.manage')) return deny('401 Unauthorized');
        Object.assign(c, { kind: 'staff', branch });
      }
      sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
        + crypto.createHash('sha1').update(key + GUID).digest('base64') + '\r\n\r\n');
      sock.setNoDelay(true); sock.setTimeout(0);
      clients.add(c);
      if (!c.kind) c.authTimer = setTimeout(() => { if (!c.kind) drop(c); }, 5000);
      else sendTo(c, { t: 'hello' });
      sock.on('close', () => drop(c));
      sock.on('data', (d) => {
        c.buf = Buffer.concat([c.buf, d]);
        if (c.buf.length > 4096) return drop(c); // our clients only send a short hello
        while (c.buf.length >= 2) {
          const op = c.buf[0] & 15, masked = c.buf[1] & 128;
          let len = c.buf[1] & 127, o = 2;
          if (len === 126) { if (c.buf.length < 4) return; len = c.buf.readUInt16BE(2); o = 4; } else if (len === 127) return drop(c);
          if (!masked) return drop(c);
          if (c.buf.length < o + 4 + len) return;
          const mask = c.buf.subarray(o, o + 4), data = Buffer.from(c.buf.subarray(o + 4, o + 4 + len));
          for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
          c.buf = c.buf.subarray(o + 4 + len);
          c.alive = true;
          if (op === 8) { try { sock.write(frame(8)); } catch {} return drop(c); }
          if (op === 9) sock.write(frame(10, data));
          if (op === 1) onMessage(c, data.toString('utf8'));
        }
      });
    } catch { deny('400 Bad Request'); }
  });
  setInterval(() => {
    for (const c of [...clients]) {
      if (!c.alive || (c.kind === 'staff' && !sessionUser(c.token))) { drop(c); continue; }
      c.alive = false;
      try { c.sock.write(frame(9)); } catch { drop(c); }
    }
  }, 30000).unref();
}
