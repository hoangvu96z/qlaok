self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Pass-through worker: it exists so the app stays installable. Nothing is cached.
// API requests, including the long-lived /api/orders/events SSE stream, go
// straight to the network. Offline support needs an explicit cache strategy first.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request));
});
