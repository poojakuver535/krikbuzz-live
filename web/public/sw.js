// Service worker: opens the app without a network, and shows wicket notifications.
// The last scorecard itself is saved by the page (see src/useMatch.js).
const CACHE = 'krikbuzz-shell-v1';

const linksIn = (text) => [...text.matchAll(/\/assets\/[\w.-]+/g)].map((match) => match[0]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const assets = linksIn(html);
    for (const css of assets.filter((path) => path.endsWith('.css'))) {
      assets.push(...linksIn(await (await fetch(css)).text())); // fonts
    }
    await cache.addAll(['/', '/icon.svg', '/icon-192.png', '/manifest.webmanifest', ...new Set(assets)]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    // Pages: the network first, so a new release shows at once
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) (await caches.open(CACHE)).put('/', response.clone());
        return response;
      } catch {
        return (await caches.match('/')) ?? Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && url.pathname.startsWith('/assets/')) (await caches.open(CACHE)).put(request, response.clone());
    return response;
  })());
});

self.addEventListener('push', (event) => {
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: '/icon-192.png', data: { url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    return open ? open.focus() : self.clients.openWindow(event.notification.data.url);
  })());
});
