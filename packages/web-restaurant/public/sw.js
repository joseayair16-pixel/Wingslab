const CACHE_NAME = 'wingslab-restaurant-v18';
const PRECACHE_URLS = [
  '/',
  '/sounds/notifica-v2.mp3',
  '/sounds/mensaje-v2.mp3',
  '/sounds/llegue-v2.mp3',
  '/sounds/rezagado-v2.mp3',
  '/wingslab-oficial-16.png',
  '/wingslab-oficial-32.png',
  '/wingslab-pwa-192.png',
  '/wingslab-pwa-512.png',
  '/wingslab-oficial-192.png',
  '/badge.png',
  '/manifest.json',
];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.allSettled(
        PRECACHE_URLS.map(function (url) {
          return cache.add(url).catch(function () {});
        })
      );
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    Promise.all([
      clients.claim(),
      caches.keys().then(function (cacheNames) {
        return Promise.all(
          cacheNames.map(function (cacheName) {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
          })
        );
      }),
    ])
  );
});

self.addEventListener('push', function (event) {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }

  const title = typeof data.title === 'string' && data.title.trim() ? data.title : 'Nuevo pedido · WingsLab';
  const payloadData = data.data && typeof data.data === 'object' ? Object.assign({}, data.data) : {};
  const blockedByUser = data.silent === true;
  // Tag único de respaldo: con un tag fijo Android puede reemplazar en silencio
  // una notificación anterior. Cada aviso debe volver a alertar.
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : `wingslab-order-${Date.now()}`;
  const options = {
    body: typeof data.body === 'string' && data.body ? data.body : 'Tienes un nuevo pedido pendiente.',
    icon: notificationImage(data.icon),
    badge: notificationImage(data.badge),
    vibrate: Array.isArray(data.vibrate) && data.vibrate.length ? data.vibrate : [800, 300, 800, 300, 800],
    requireInteraction: data.requireInteraction !== undefined ? Boolean(data.requireInteraction) : true,
    silent: blockedByUser,
    renotify: !blockedByUser,
    timestamp: Date.now(),
    data: payloadData,
    tag,
  };

  event.waitUntil(
    self.registration.showNotification(title, options).catch(function (error) {
      // Reintento minimalista si el sistema rechaza iconos/badge/opciones extra.
      const minimal = {
        body: options.body,
        vibrate: options.vibrate,
        requireInteraction: options.requireInteraction,
        silent: options.silent,
        renotify: options.renotify,
        timestamp: options.timestamp,
        data: options.data,
        tag: options.tag,
      };
      return self.registration.showNotification(title, minimal).catch(function (fallbackError) {
        console.error('[SW] No se pudo mostrar la notificación push', error, fallbackError);
      });
    })
  );
});

function notificationImage(value) {
  if (!value) return '/wingslab-oficial-192.png';
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin === self.location.origin && ['/app-icon-192.png', '/app-icon-512.png', '/badge.png', '/SaDeL.png', '/wingslab-pwa-192.png', '/wingslab-oficial-192.png'].includes(url.pathname)) {
      return '/wingslab-oficial-192.png';
    }
  } catch (e) {}
  return value;
}

self.addEventListener('notificationclick', function(event) {
  event.notification.close();

  const data = event.notification.data || {};
  const orderId = data.orderId || data.id || null;
  const action = data.action || 'open';
  let targetPath = typeof data.url === 'string' && data.url ? data.url : (orderId ? `/?orderId=${encodeURIComponent(orderId)}` : '/');
  // Solo navegación interna del mismo origen.
  try {
    const parsed = new URL(targetPath, self.location.origin);
    if (parsed.origin !== self.location.origin) targetPath = '/';
  } catch {
    targetPath = '/';
  }

  event.waitUntil((async () => {
    if (orderId) {
      try {
        const db = await new Promise((resolve, reject) => {
          const req = self.indexedDB.open('sadel-push', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('pending', { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction('pending', 'readwrite');
        tx.objectStore('pending').put({ id: 'orderId', value: orderId, action });
        await new Promise(r => { tx.oncomplete = r; });
      } catch {}
    }

    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const targetClient = windowClients.find(c => c.url.startsWith(self.location.origin));

    if (targetClient) {
      await targetClient.focus();
      for (let i = 0; i < 5; i++) {
        try {
          targetClient.postMessage({ type: 'NOTIFICATION_CLICK', orderId, action });
          break;
        } catch {}
        await new Promise(r => setTimeout(r, 600));
      }
    } else {
      await self.clients.openWindow(targetPath);
    }
  })());
});

self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {
      return Promise.all(
        windowClients.map(function (client) {
          return client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
        })
      );
    })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Navigation (HTML): network-first sin caché HTTP, fallback a la app shell cacheada
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).then(function (networkResponse) {
        return networkResponse;
      }).catch(function () {
        return caches.match(event.request).then(function (cached) {
          if (cached) return cached;
          return caches.match('/');
        });
      })
    );
    return;
  }

  if (url.pathname.startsWith('/sounds/')) {
    event.respondWith(
      caches.match(event.request).then(function (cached) {
        if (cached) return cached;
        return fetch(event.request).then(function (response) {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              cache.put(event.request, copy);
            });
          }
          return response;
        });
      })
    );
  }
});
