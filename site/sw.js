// Offline support. App files: cached, refreshed in the background. Brand lists and logo images: cached as they are used.
const VERSION = '__BUILD__';
const SHELL = 'shell-' + VERSION, DATA = 'data-v1', IMGS = 'imgs-v1';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './data/index.json', './data/featured.json'];
const MAX_IMGS = 400;

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim(name, max) { const c = await caches.open(name); const ks = await c.keys(); for (let i = 0; i < ks.length - max; i++) await c.delete(ks[i]); }
function staleWhileRevalidate(req, name) {
  return caches.open(name).then(c => c.match(req).then(hit => {
    const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
}
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'upload.wikimedia.org') {
    e.respondWith(caches.open(IMGS).then(c => c.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trim(IMGS, MAX_IMGS); } return res; }))));
    return;
  }
  if (url.origin === location.origin && url.pathname.includes('/data/brands-')) { e.respondWith(staleWhileRevalidate(req, DATA)); return; }
  if (url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) { e.respondWith(staleWhileRevalidate(req, DATA)); return; }
  if (url.origin === location.origin) e.respondWith(staleWhileRevalidate(req, SHELL));
});
