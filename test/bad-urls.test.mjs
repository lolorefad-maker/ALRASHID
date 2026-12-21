// Malformed addresses must never stop the server (one "//" request used to take it down for everyone).
import http from 'node:http';
const BASE = new URL(process.env.BASE || 'http://localhost:4100');
let pass = 0, fail = 0;
const get = (path, method = 'GET') => new Promise((r) => { const q = http.request({ host: BASE.hostname, port: BASE.port, path, method, timeout: 8000 }, (x) => { x.resume(); x.on('end', () => r(x.statusCode)); }); q.on('error', (e) => r(e.code)); q.on('timeout', () => { q.destroy(); r('timeout'); }); q.end(); });
for (const p of ['//', '///', '//:', '//[', '/%', '/%E0%A4%A', '/%00', '/..%2f..%2f.env', '//js//app.js', '/api/%', '/api/visits/%E0%A4%A', '/api//', '/api/public/content/%', '/t/%', '*', 'http://', '/?%', '/js/', '/icons/'])
  for (const m of ['GET', 'HEAD', 'POST']) {
    const st = await get(p, m), alive = await get('/api/health');
    if (typeof st === 'number' && alive === 200) pass++; else { fail++; console.log('  ✗', m, p, st, 'health:', alive); }
  }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
