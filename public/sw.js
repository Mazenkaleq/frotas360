// Service Worker para suporte PWA Standalone Frotas 360 Condutor
// Suporte a ativação imediata e atualização silenciosa sem intervenção do usuário
const CACHE_NAME = 'frotas360-pwa-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Ignora requisições de API, chamadas Cloudflare D1 ou POST/PUT
  if (
    event.request.method !== 'GET' || 
    event.request.url.includes('/api/') ||
    event.request.url.includes('cloudflare.com') ||
    event.request.url.includes('nominatim.openstreetmap.org') ||
    event.request.url.includes('router.project-osrm.org')
  ) {
    return;
  }

  // Network-First com fallback de cache para sempre priorizar a versão mais recente
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
