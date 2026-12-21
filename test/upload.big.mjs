// Large upload from a phone on a bad network: 550 MB in 12 MB pieces, lost replies, gaps, resume, limits.
// Run with the server up: node test/upload.big.mjs  (reseed afterwards)
import crypto from 'node:crypto';
const BASE = process.env.BASE || 'http://localhost:4100';
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('  ✓', m); } else { fail++; console.log('  ✗', m, x !== undefined ? JSON.stringify(x).slice(0, 300) : ''); } };
const login = async (u) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Rashed@2026' }) })).json()).token;
const T = await login('cashier');
const call = async (p, o = {}) => { const r = await fetch(BASE + '/api' + p, { method: o.method || 'GET', headers: { Authorization: 'Bearer ' + T, 'Content-Type': o.raw ? 'application/octet-stream' : 'application/json' }, body: o.raw || (o.body ? JSON.stringify(o.body) : undefined) }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

const SIZE = 550 * 1024 * 1024;
const file = Buffer.alloc(SIZE);
crypto.randomFillSync(file, 0, Math.min(SIZE, 64 * 1024 * 1024));
for (let o = 64 * 1024 * 1024; o < SIZE; o += 64 * 1024 * 1024) file.copy(file, o, 0, Math.min(64 * 1024 * 1024, SIZE - o));
file.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ftyp
const sha = crypto.createHash('sha256').update(file).digest('hex');

console.log('1) limits');
ok((await call('/content/upload/init', { method: 'POST', body: { kind: 'raw', name: 'big.mp4', mime: 'video/mp4', size: 601 * 1024 * 1024 } })).status === 400, 'over 600 MB refused up front');

console.log('2) 550 MB with a bad network');
const init = await call('/content/upload/init', { method: 'POST', body: { kind: 'raw', name: 'big.mp4', mime: 'video/mp4', size: SIZE } });
ok(init.status === 200 && init.data.chunk === 12 * 1024 * 1024, '12 MB pieces');
const id = init.data.upload_id, CH = init.data.chunk;
const t0 = Date.now();
let off = 0, n = 0, lostReplies = 0, resyncs = 0;
while (off < SIZE) {
  const part = file.subarray(off, off + CH);
  let r = await call(`/content/upload/${id}/chunk?offset=${off}`, { method: 'POST', raw: part });
  n++;
  if (n % 7 === 0) { // the reply "got lost": the phone sends the same piece again
    r = await call(`/content/upload/${id}/chunk?offset=${off}`, { method: 'POST', raw: part }); lostReplies++;
    if (r.status !== 200 || r.data.received !== off + part.length) { ok(false, 'resent piece accepted', r); break; }
  }
  if (n % 11 === 0) { // phone thinks it is further than it is → server tells it where to continue
    const bad = await call(`/content/upload/${id}/chunk?offset=${off + part.length + CH}`, { method: 'POST', raw: part });
    if (bad.status !== 400 || bad.data.details?.expected !== off + part.length) { ok(false, 'gap detected with the right offset', bad.data); break; }
    resyncs++;
  }
  if (n === 20) { // app was closed and reopened: ask where it stands
    const st = await call(`/content/upload/${id}`);
    ok(st.status === 200 && st.data.received === off + part.length, 'status shows how much arrived, to continue from there', st.data);
  }
  if (r.status !== 200) { ok(false, 'piece ' + n, r.data); break; }
  off = r.data.received;
}
const secs = (Date.now() - t0) / 1000;
ok(off === SIZE, `all ${n} pieces arrived (${lostReplies} resent, ${resyncs} gaps fixed) in ${secs.toFixed(0)} s on this machine`);
const done = await call(`/content/upload/${id}/done`, { method: 'POST', body: { duration: 300 } });
ok(done.status === 200 && done.data.size === SIZE, 'file completed and saved', done.data);
ok(done.data.sha256 === sha, 'stored file is byte-identical (sha256 matches)');
const g = await fetch(`${BASE}/api/content/assets/${done.data.id}/file`, { headers: { Authorization: 'Bearer ' + T, Range: `bytes=${SIZE - 1000}-` } });
ok(g.status === 206 && (await g.arrayBuffer()).byteLength === 1000, 'end of the file streams back (seeking works)');
ok((await call(`/content/upload/${id}`)).status === 404, 'finished session is closed');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
