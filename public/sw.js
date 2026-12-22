// Service worker: keeps the whole app on the device so it opens and works without internet
// (reception + cashier queue their work locally — see offline in lib.js). Data always comes live from the server when online.
const CACHE = 'alrashed-v12';
const PAGES = ['appointments', 'branches', 'builder', 'cameras', 'customer', 'customers', 'dashboard', 'departments', 'einvoice', 'finance', 'hr', 'inventory', 'invoices', 'jobcard',
  'ledger', 'linked', 'messages', 'my', 'office', 'pos', 'products', 'reception', 'reports', 'settings', 'station', 'subscriptions', 'vehicle', 'growth', 'ops', 'jobcard-extra', 'retention', 'studio', 'shoot', 'supplier-invoices'];
const SHELL = ['/', '/index.html', '/css/app.css', '/js/app.js', '/js/lib.js', '/js/barcode.js', '/js/qr-read.js', '/js/item-codes.js', '/js/live.js', '/js/anpr-global.js', '/vendor/qrcode.js', '/manifest.webmanifest', '/icons/icon.svg',
  ...PAGES.map((p) => `/js/pages/${p}.js`)];
self.addEventListener('install', (e) => {
  // one missing file must not stop the rest from being cached
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // network first (updates are instant), cache when offline; SPA routes fall back to the app shell
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || (e.request.mode === 'navigate' ? caches.match('/index.html') : Response.error()))));
});
