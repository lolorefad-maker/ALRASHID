// Al-Rashed OS — HTTP server entry
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './core/db.js';
import { Router, HttpError, readBody, send } from './core/http.js';
import { sessionUser, apiKeyUser, parseCookies, clientIp, resolveBranch, mustSetup2fa } from './core/auth.js';
import { bootstrap } from './bootstrap.js';
import { scheduleBackups } from './lib/backup.js';

import authRoutes from './modules/auth.js';
import coreRoutes from './modules/core.js';
import customerRoutes from './modules/customers.js';
import visitRoutes from './modules/visits.js';
import invoiceRoutes from './modules/invoices.js';
import inventoryRoutes from './modules/inventory.js';
import financeRoutes from './modules/finance.js';
import hrRoutes from './modules/hr.js';
import cameraRoutes from './modules/cameras.js';
import aiRoutes from './modules/ai.js';
import einvoiceRoutes from './modules/einvoice.js';
import adminRoutes from './modules/admin.js';
import publicApiRoutes from './modules/publicapi.js';
import dashboardRoutes from './modules/dashboard.js';
import branchRoutes from './modules/branches.js';
import productRoutes from './modules/products.js';
import accountingRoutes from './modules/accounting.js';
import posRoutes from './modules/pos.js';
import linkedRoutes from './modules/linked.js';
import builderRoutes from './modules/builder.js';
import { resumeInstances } from './lib/builder.js';
import messageRoutes from './modules/messages.js';
import appointmentRoutes from './modules/appointments.js';
import loyaltyRoutes from './modules/loyalty.js';
import displayRoutes from './modules/display.js';
import offlineRoutes from './modules/offline.js';
import growthRoutes from './modules/growth.js';
import retentionRoutes from './modules/retention.js';
import contentRoutes from './modules/content.js';
import inspectionRoutes from './modules/inspections.js';
import opsRoutes from './modules/ops.js';
import supplierInvoiceRoutes from './modules/supplier-invoices.js';
import frontdeskRoutes from './modules/frontdesk.js';
import { attachLive, changed } from './core/live.js';
import { startScheduler } from './lib/scheduler.js';

bootstrap();

const router = new Router();
[authRoutes, coreRoutes, customerRoutes, visitRoutes, invoiceRoutes, inventoryRoutes, financeRoutes, hrRoutes,
  cameraRoutes, aiRoutes, einvoiceRoutes, adminRoutes, publicApiRoutes, dashboardRoutes, branchRoutes, productRoutes, accountingRoutes, posRoutes, linkedRoutes, process.env.DISABLE_BUILDER === '1' ? () => {} : builderRoutes, messageRoutes, appointmentRoutes, loyaltyRoutes, displayRoutes, offlineRoutes, growthRoutes, retentionRoutes, contentRoutes, inspectionRoutes, opsRoutes, frontdeskRoutes, supplierInvoiceRoutes].forEach((r) => r(router));

const PUBLIC_DIR = path.join(ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.yaml': 'text/plain; charset=utf-8',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  // public pages for customers (no login): receipt link, online booking, waiting-room screen
  if (/^\/r\/[\w-]{20,}$/.test(rel)) rel = '/receipt.html';
  else if (rel === '/book' || rel.startsWith('/book/')) rel = '/book.html';
  else if (rel === '/screen') rel = '/screen.html';
  else if (rel === '/kiosk' || rel === '/join') rel = '/kiosk.html'; // the customers' check-in tablet
  else if (/^\/t\/[\w-]{20,}$/.test(rel)) rel = '/track.html';
  else if (/^\/me\/[\w-]{20,}$/.test(rel)) rel = '/portal.html';
  else if (/^\/stop\/[\w-]{20,}$/.test(rel)) rel = '/stop.html';
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA fallback
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    const ext = path.extname(file);
    const isImg = ['.png', '.svg', '.ico', '.jpg', '.woff2'].includes(ext);
    // big model / runtime files (5–15 MB) change only with a new file name → cache them for a week
    const isBig = ['.onnx', '.wasm'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // revalidate code on every load so updates reach phones immediately
      'Cache-Control': isBig ? 'public, max-age=604800' : isImg ? 'public, max-age=86400' : 'no-cache',
      'Content-Length': st.size,
      'Last-Modified': st.mtime.toUTCString(),
      ...SECURITY_HEADERS,
    });
    fs.createReadStream(file).pipe(res);
  });
}

// a malformed address (e.g. "//" or "/%") must get an error answer, never stop the server for everyone
const server = http.createServer((req, res) => handle(req, res).catch((e) => {
  const malformed = e instanceof URIError || e?.code === 'ERR_INVALID_URL';
  if (!malformed) console.error('[server]', req.method, String(req.url).split('?')[0], e);
  if (res.headersSent) return res.destroy();
  res.writeHead(malformed ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(malformed ? 'Bad request' : 'Server error');
}));
async function handle(req, res) {
  const url = new URL(req.url.replace(/^\/{2,}/, '/'), 'http://localhost');
  const pathname = url.pathname;
  if (pathname === '/vendor/qrcode.js') {
    res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'public, max-age=86400' });
    return fs.createReadStream(path.join(ROOT, 'node_modules', 'qrcode-generator', 'qrcode.js')).pipe(res);
  }
  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
  // the public website (another domain) books through /api/public/* — no cookies, so an open CORS policy is safe here
  if (pathname.startsWith('/api/public/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }

  const ctx = { req, res, url, query: Object.fromEntries(url.searchParams), ip: clientIp(req), params: {}, body: {} };
  try {
    // Meta's servers check a media link with HEAD before downloading it
    const m = router.match(req.method === 'HEAD' && pathname.startsWith('/api/public/content/') ? 'GET' : req.method, pathname);
    if (!m) throw new HttpError(404, 'مسار غير معروف');
    ctx.params = m.params;

    // identify caller: session cookie, Bearer session token, or API key
    const auth = String(req.headers.authorization || '');
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    if (bearer?.startsWith('rk_')) ctx.user = apiKeyUser(bearer);
    else ctx.user = sessionUser(bearer || parseCookies(req).rs_session);
    ctx.branch = resolveBranch(ctx);
    if (mustSetup2fa(ctx.user) && !pathname.startsWith('/api/auth/') && pathname !== '/api/meta')
      throw new HttpError(403, 'فعّل التحقق بخطوتين لحسابك أولاً (حسابي ← التحقق بخطوتين)', { code: 'setup_2fa' });

    // CSRF guard for cookie-based state-changing requests
    if (req.method !== 'GET' && !bearer && ctx.user) {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'طلب مرفوض (CSRF)');
    }
    // API keys are read-only unless granted write scope
    if (ctx.user?.apiKey && req.method !== 'GET' && !ctx.user.scopes.includes('write')) {
      throw new HttpError(403, 'مفتاح API للقراءة فقط');
    }

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const raw = await readBody(req);
      ctx.rawBody = raw;
      const ct = String(req.headers['content-type'] || '');
      if (raw.length && ct.includes('application/json')) {
        try { ctx.body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'JSON غير صالح'); }
      }
    }

    let result;
    for (const h of m.handlers) {
      result = await h(ctx);
      if (res.headersSent) return;
    }
    send(res, 200, result === undefined ? { ok: true } : result, SECURITY_HEADERS);
    // anything that moves a car (camera, tablet, job card, invoice) refreshes every open screen of the branch
    if (req.method !== 'GET' && req.method !== 'HEAD' && ctx.branch && /^\/api\/(visits|invoices|cameras|frontdesk|public\/kiosk|offline|appointments|v1\/visits)/.test(pathname)) changed(ctx.branch);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[error]', req.method, pathname, e);
    send(res, status, { error: status >= 500 ? 'خطأ داخلي في الخادم' : e.message, details: e.details }, SECURITY_HEADERS);
  }
}

attachLive(server, clientIp);
const PORT = Number(process.env.PORT || 4100);
server.listen(PORT, () => {
  console.log(`\n  Al-Rashed OS  ▸  http://localhost:${PORT}\n`);
  scheduleBackups();
  startScheduler();
  if (process.env.DISABLE_BUILDER !== '1') resumeInstances().catch((e) => console.error('[builder]', e.message));
});
