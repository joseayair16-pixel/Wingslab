const CACHE_NAME = 'wingslab-customer-v34';

// El worker puede registrarse con alcance `/` (comensal) o `/reparto/`
// (PWA de reparto en su origen dedicado). El arranque offline debe ser el de
// la app que corresponde a cada alcance.
const IS_DRIVER_SCOPE = (function () {
  try {
    var pathname = new URL(self.registration.scope).pathname.replace(/\/+$/, '');
    return pathname === '/reparto';
  } catch (e) {
    return false;
  }
})();
const HOME_PATH = IS_DRIVER_SCOPE ? '/reparto' : '/';

// App shell mínimo para que la PWA instalada abra aunque no haya red
// (la navegación sigue siendo network-first; esto solo garantiza un arranque offline).
const PRECACHE_URLS = IS_DRIVER_SCOPE
  ? [
    '/reparto',
    '/reparto/manifest.webmanifest',
    '/app-icon-192.png',
    '/app-icon-512.png',
    '/wingslab-oficial-192.png',
    '/badge.png',
  ]
  : [
    '/',
    '/manifest.webmanifest',
    '/wingslab-pwa-192.png',
    '/wingslab-pwa-512.png',
    '/wingslab-oficial-192.png',
    '/wingslab-oficial-512.png',
    '/wingslab-oficial-maskable-512.png',
    '/wingslab-oficial-16.png',
    '/wingslab-oficial-32.png',
    '/badge.png',
  ];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.allSettled(
        PRECACHE_URLS.map(function (url) {
          return cache.add(url).catch(function () {});
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    Promise.all([
      clients.claim(),
      flushPendingSubscription().catch(function () {}),
      caches.keys().then(function (cacheNames) {
        return Promise.all(
          cacheNames.map(function (cacheName) {
            if (cacheName === CACHE_NAME) return undefined;
            if (cacheName.startsWith('wingslab-customer-') || cacheName.startsWith('sadel-customer-')) {
              return caches.delete(cacheName);
            }
            return undefined;
          })
        );
      })
    ])
  );
});

function showPushNotification(data) {
  const title = typeof data.title === 'string' && data.title.trim() ? data.title : 'Notificación de WingsLab';
  const payloadData = Object.assign({}, data.data && typeof data.data === 'object' ? data.data : {});
  const orderId = typeof payloadData.orderId === 'string' ? payloadData.orderId : '';
  if (orderId && !payloadData.url) {
    payloadData.url = '/?orderId=' + encodeURIComponent(orderId);
  }
  const options = {
    body: typeof data.body === 'string' && data.body ? data.body : 'Tienes un nuevo mensaje sobre tu pedido.',
    icon: notificationImage(data.icon),
    badge: notificationImage(data.badge),
    vibrate: Array.isArray(data.vibrate) && data.vibrate.length ? data.vibrate : [500, 250, 500, 250, 500],
    requireInteraction: data.requireInteraction === true,
    data: payloadData,
    timestamp: Date.now(),
  };
  if (typeof data.silent === 'boolean') options.silent = data.silent;
  if (data.tag) {
    options.tag = String(data.tag);
    // Si el aviso reemplaza a otro del mismo pedido, vuelve a alertar.
    options.renotify = data.renotify !== false;
  }
  return self.registration.showNotification(title, options).catch(function (error) {
    const minimal = {
      body: options.body,
      data: options.data,
      tag: options.tag,
      renotify: options.renotify,
      requireInteraction: options.requireInteraction,
      vibrate: options.vibrate,
      timestamp: options.timestamp,
    };
    return self.registration.showNotification(title, minimal).catch(function (fallbackError) {
      console.error('[SW] No se pudo mostrar la notificación push', error, fallbackError);
    });
  });
}

self.addEventListener('push', function (event) {
  // Cada despertar push es una oportunidad para reportar una suscripción que
  // haya quedado pendiente tras una rotación con error de red/sesión.
  const syncPending = flushPendingSubscription().catch(function () {});
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  if (data && data.data && data.data.probe === true) {
    event.waitUntil(syncPending);
    return;
  }
  event.waitUntil(Promise.all([showPushNotification(data), syncPending]));
});

function notificationImage(value) {
  if (!value) return '/wingslab-oficial-192.png';
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin === self.location.origin && ['/app-icon-192.png', '/app-icon-512.png', '/badge.png', '/SaDeL.png', '/wingslab-pwa-192.png'].includes(url.pathname)) {
      return '/wingslab-oficial-192.png';
    }
  } catch (e) {}
  return value;
}

self.addEventListener('notificationclick', function (event) {
  event.notification.close();

  const data = event.notification.data || {};
  const relativePath = data.url
    ? data.url
    : data.orderId
      ? `${HOME_PATH}?orderId=${encodeURIComponent(data.orderId)}`
      : HOME_PATH;
  let urlToOpen = self.location.origin + HOME_PATH;
  try {
    const target = new URL(relativePath, self.location.origin);
    if (IS_DRIVER_SCOPE && target.pathname === '/reparto/') target.pathname = '/reparto';
    if (target.origin === self.location.origin && target.protocol === new URL(self.location.origin).protocol) urlToOpen = target.href;
  } catch {}

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async function (windowClients) {
      const sameOrigin = windowClients.filter(function (client) {
        try { return new URL(client.url).origin === self.location.origin; } catch { return false; }
      });
      // La PWA del comensal y la del repartidor comparten origen; preferir una
      // ventana del comensal (fuera de /reparto/) al abrir una notificación.
      let matchingClient = sameOrigin.find(function (client) {
        try { return !new URL(client.url).pathname.startsWith('/reparto'); } catch { return false; }
      }) || sameOrigin[0] || null;

      if (matchingClient) {
        try {
          matchingClient.postMessage({
            type: 'NOTIFICATION_CLICK',
            orderId: data.orderId,
            url: data.url,
          });
        } catch {}
        if ('focus' in matchingClient) {
          try { await matchingClient.focus(); } catch {}
        }
        if ('navigate' in matchingClient && matchingClient.url !== urlToOpen) {
          try {
            const navigated = await matchingClient.navigate(urlToOpen);
            if (navigated) matchingClient = navigated;
          } catch {
            return clients.openWindow(urlToOpen);
          }
        }
        return matchingClient.focus ? matchingClient.focus().catch(function () {}) : matchingClient;
      }
      return clients.openWindow(urlToOpen);
    })
  );
});

// ---------- Re-suscripción push auto-gestionada por el SW ----------
// Cuando iOS/Android rota o expira la suscripción (pushsubscriptionchange), el SW
// se re-suscribe por sí mismo y notifica al backend, SIN depender de que haya
// una pestaña de la app abierta. Si la red o la sesión fallan, deja la
// suscripción pendiente para reintentarla en el siguiente despertar.

function openSecretsDb() {
  return new Promise(function (resolve, reject) {
    var request = indexedDB.open('sadel-subscription', 1);
    request.onupgradeneeded = function () {
      var db = request.result;
      if (!db.objectStoreNames.contains('secrets')) {
        db.createObjectStore('secrets');
      }
    };
    request.onsuccess = function () { resolve(request.result); };
    request.onerror = function () { reject(request.error); };
  });
}

function readSecrets() {
  return openSecretsDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('secrets', 'readonly');
      var req = tx.objectStore('secrets').get('push');
      req.onsuccess = function () {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = function () {
        db.close();
        reject(req.error);
      };
    });
  }).catch(function () { return null; });
}

function readSecretKey(key) {
  return openSecretsDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('secrets', 'readonly');
      var req = tx.objectStore('secrets').get(key);
      req.onsuccess = function () {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = function () {
        db.close();
        reject(req.error);
      };
    });
  }).catch(function () { return null; });
}

function deleteSecretKey(key) {
  return openSecretsDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction('secrets', 'readwrite');
      tx.objectStore('secrets').delete(key);
      tx.oncomplete = function () { db.close(); resolve(); };
      tx.onerror = tx.onabort = function () { db.close(); resolve(); };
    });
  }).catch(function () {});
}

function savePendingSubscription(subscription, expectedToken) {
  var body = serializeSubscription(subscription);
  if (!body) return Promise.resolve();
  return readSecrets().then(function (current) {
    // Si la sesión cambió o se cerró mientras se intentaba reportar, no
    // guardamos una suscripción de la cuenta anterior.
    if (expectedToken && (!current || current.token !== expectedToken)) return;
    return openSecretsDb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('secrets', 'readwrite');
        var store = tx.objectStore('secrets');
        var read = store.get('push');
        read.onsuccess = function () {
          if (read.result && read.result.token === current.token) {
            store.put({ endpoint: body.endpoint, keys: body.keys, pendingAt: Date.now() }, 'pending-subscription');
          }
        };
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = tx.onabort = function () { db.close(); resolve(); };
      });
    }).catch(function () {});
  }).catch(function () {});
}

function updateStoredEndpoint(endpoint) {
  return openSecretsDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction('secrets', 'readwrite');
      var store = tx.objectStore('secrets');
      var read = store.get('push');
      read.onsuccess = function () {
        if (read.result && read.result.token) store.put(Object.assign({}, read.result, { endpoint: endpoint }), 'push');
      };
      tx.oncomplete = function () { db.close(); resolve(); };
      tx.onerror = tx.onabort = function () { db.close(); resolve(); };
    });
  }).catch(function () {});
}

async function clearPendingSubscriptionIfMatches(endpoint) {
  const pending = await readSecretKey('pending-subscription');
  if (!pending) return;
  if (!endpoint || pending.endpoint === endpoint) {
    await deleteSecretKey('pending-subscription');
  }
}

async function flushPendingSubscription() {
  const pending = await readSecretKey('pending-subscription');
  if (!pending || !pending.endpoint || !pending.keys) return false;
  const secrets = await readSecrets();
  if (!secrets || !secrets.token) return false;
  const body = { endpoint: pending.endpoint, keys: pending.keys };
  const ok = await reportSubscriptionToBackend({ endpoint: pending.endpoint, toJSON: function () { return { keys: pending.keys }; } }, secrets.token, body);
  if (ok) {
    await clearPendingSubscriptionIfMatches(pending.endpoint);
    return true;
  }
  // Si el token expiró (401), conservamos el pendiente para que la página lo
  // resuelva al abrirse con un token renovado; nunca descartamos el endpoint.
  return false;
}

function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var rawData = atob(base64);
  var outputArray = new Uint8Array(rawData.length);
  for (var i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function notifyOpenClients() {
  return clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {
    return Promise.all(
      windowClients.map(function (client) {
        return client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
      })
    );
  });
}

function serializeSubscription(subscription) {
  var keys = subscription && typeof subscription.toJSON === 'function' ? subscription.toJSON().keys : null;
  if (!keys) return null;
  return {
    endpoint: subscription.endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
  };
}

async function reportSubscriptionToBackend(subscription, token, serializedBody) {
  var body = serializedBody || serializeSubscription(subscription);
  if (!body || !token) return false;
  for (var attempt = 0; attempt < 3; attempt++) {
    // El usuario pudo cerrar sesión o cambiar de cuenta durante la espera.
    var current = await readSecrets();
    if (!current || current.token !== token) return false;
    try {
      var response = await fetch('/api/notifications/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        var result = await response.json();
        if (!result.bindingId) return false;
        // Commit only while the same session is still present. The logout
        // transaction atomically removes both secrets and this binding.
        var saved = await rememberWorkerBinding(token, subscription.endpoint, result.bindingId);
        if (saved) {
          await updateStoredEndpoint(subscription.endpoint);
          await clearPendingSubscriptionIfMatches(subscription.endpoint);
        } else {
          await flushWorkerUnpairs();
        }
        return saved;
      }
      if (response.status !== 429 && response.status < 500) return false;
    } catch {
      // Los fallos de red y los tiempos de espera también son transitorios.
    }
    if (attempt < 2) await new Promise(function (resolve) { setTimeout(resolve, 1000 * Math.pow(2, attempt)); });
  }
  return false;
}

function rememberWorkerBinding(token, endpoint, bindingId) {
  return openSecretsDb().then(function (db) {
    return new Promise(function (resolve) {
      var tx = db.transaction('secrets', 'readwrite');
      var store = tx.objectStore('secrets');
      var read = store.get('push');
      var saved = false;
      read.onsuccess = function () {
        if (read.result && read.result.token === token) {
          store.put({ endpoint: endpoint, bindingId: bindingId }, 'worker-binding');
          saved = true;
        } else {
          // Journal first, then try the network. Distinct generations never
          // overwrite one another, even if the endpoint is reused.
          store.put({ endpoint: endpoint, bindingId: bindingId }, 'pending-unpair:' + bindingId);
        }
      };
      tx.oncomplete = function () { db.close(); resolve(saved); };
      tx.onerror = tx.onabort = function () { db.close(); resolve(false); };
    });
  }).catch(function () { return false; });
}

async function flushWorkerUnpairs() {
  var db;
  try {
    db = await openSecretsDb();
    var pending = await new Promise(function (resolve, reject) {
      var tx = db.transaction('secrets', 'readonly');
      var store = tx.objectStore('secrets');
      var keys = store.getAllKeys();
      var values = store.getAll();
      tx.oncomplete = function () {
        resolve(keys.result.map(function (key, i) { return [key, values.result[i]]; })
          .filter(function (entry) { return typeof entry[0] === 'string' && entry[0].indexOf('pending-unpair:') === 0; }));
      };
      tx.onerror = tx.onabort = function () { reject(tx.error); };
    });
    for (var entry of pending) {
      try {
        var res = await fetch('/api/notifications/unpair', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: entry[1].endpoint, endpointBindingId: entry[1].bindingId }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) continue;
        await new Promise(function (resolve, reject) {
          var tx = db.transaction('secrets', 'readwrite');
          tx.objectStore('secrets').delete(entry[0]);
          tx.oncomplete = resolve;
          tx.onerror = tx.onabort = function () { reject(tx.error); };
        });
      } catch (e) { /* retain for next wake */ }
    }
  } catch (e) { /* retain for next wake */ }
  finally { if (db) db.close(); }
}

self.addEventListener('message', function (event) {
  if (!event.data) return;
  if (event.data.type === 'FLUSH_PUSH_UNPAIRS') {
    event.waitUntil(Promise.all([flushWorkerUnpairs(), flushPendingSubscription().catch(function () {})]));
  } else if (event.data.type === 'FLUSH_PUSH_QUEUE') {
    event.waitUntil(flushPendingSubscription().catch(function () {}));
  } else if (event.data.type === 'CLEAR_PENDING_SUBSCRIPTION') {
    event.waitUntil(clearPendingSubscriptionIfMatches(event.data.endpoint));
  }
});

function resubscribeInServiceWorker(attempts, providedSubscription) {
  attempts = attempts || 0;
  return readSecrets().then(function (secrets) {
    // Sin secrets no hay forma de re-suscribir ni reportar al backend estando
    // la app cerrada; avisa a las ventanas por si alguna puede hacerlo. La app
    // además re-sincroniza al volver (visibilitychange), que es la red de seguridad.
    if (!secrets || !secrets.token) {
      return notifyOpenClients();
    }
    var options = { userVisibleOnly: true };
    if (secrets.vapidKey) {
      options.applicationServerKey = urlBase64ToUint8Array(secrets.vapidKey);
    }
    function syncRotatedSubscription(newSubscription) {
      if (!newSubscription) return notifyOpenClients();
      return reportSubscriptionToBackend(newSubscription, secrets.token).then(function (reported) {
        if (!reported) return savePendingSubscription(newSubscription, secrets.token).then(notifyOpenClients);
        return notifyOpenClients();
      });
    }
    if (providedSubscription) return syncRotatedSubscription(providedSubscription);
    return self.registration.pushManager.subscribe(options)
      .then(syncRotatedSubscription)
      .catch(function (err) {
        if (err && err.name === 'NotAllowedError') {
          // Permiso revocado: no insistir en segundo plano.
          return notifyOpenClients();
        }
        // InvalidStateError: la sub vieja quedó huérfana y hay que limpiarla
        // antes de poder crear la nueva. Tras limpiarla, re-suscribimos y
        // reportamos al backend (no abandonar sin su suscripción).
        if (err && err.name === 'InvalidStateError') {
          return self.registration.pushManager.getSubscription()
            .then(function (stale) {
              if (stale) { return stale.unsubscribe().catch(function () {}); }
            })
            .then(function () {
              return self.registration.pushManager.subscribe(options);
            })
            .then(syncRotatedSubscription)
            .catch(function () {
              return notifyOpenClients();
            });
        }
        // Fallo transitorio: reintenta con backoff.
        if (attempts < 4) {
          return new Promise(function (resolve) {
            setTimeout(function () {
              resubscribeInServiceWorker(attempts + 1).then(resolve);
            }, 1000 * Math.pow(2, attempts));
          });
        }
        return notifyOpenClients();
      });
  });
}

self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(resubscribeInServiceWorker(0, event.newSubscription || null));
});


self.addEventListener('fetch', function (event) {
  var requestUrl = new URL(event.request.url);

  // En desarrollo (localhost) el servidor de Next cambia los nombres de chunks
  // al recompilar y nada de /_next/ es cacheable: dejar todo a la red.
  var isLocalDev = self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1';

  if (event.request.method !== 'GET' || !requestUrl.protocol.startsWith('http')) return;
  // External assets (including Maps and Places) must use the browser's normal
  // network path, not the worker's CSP or an offline copy of a Google script.
  if (requestUrl.origin !== self.location.origin) return;
  if (requestUrl.pathname.includes('socket.io')) return;
  // Never cache authenticated/private API responses. Offline requests fail
  // explicitly rather than exposing a previous account's orders on this device.
  if (requestUrl.pathname.startsWith('/api/')) return;
  // Next dev assets use a changing ?v= timestamp and disappear on restart.
  // Leave them to the browser rather than caching or serving a mismatched copy.
  if (requestUrl.pathname.startsWith('/_next/static/') && requestUrl.searchParams.has('v')) return;
  if (isLocalDev && requestUrl.pathname.startsWith('/_next/')) return;

  // En el origen del comensal, /reparto ya no se sirve aquí: el navegador debe
  // seguir el redirect al origen dedicado sin que el SW lo siga internamente
  // (de lo contrario seguiría renderizando dentro de la PWA del comensal).
  if (!IS_DRIVER_SCOPE && (requestUrl.pathname === '/reparto' || requestUrl.pathname.startsWith('/reparto/'))) return;

  // Navigation (HTML pages): network-first and bypass the browser HTTP cache
  // so a deployed app shell/version update is picked up immediately.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).then(function (networkResponse) {
        return networkResponse;
      }).catch(function () {
        // En local el HTML cacheado suele ser de una compilación anterior: servirlo
        // deja la pestaña sin hidratar (splash pegado). Mejor el error del navegador.
        if (isLocalDev) return Response.error();
        return caches.match(event.request).then(function (cached) {
          if (cached) return cached;
          // La app del repartidor no debe caer en el inicio del comensal: si el
          // destino no está cacheado, usa su propio arranque canónico.
          var isDriverRoute = requestUrl.pathname === '/reparto' || requestUrl.pathname.indexOf('/reparto/') === 0;
          var fallbackUrl = isDriverRoute ? '/reparto' : '/';
          return caches.match(fallbackUrl).then(function (fallback) { return fallback || Response.error(); });
        });
      })
    );
    return;
  }

  // JavaScript and CSS: network-first, no image fallback
  if (requestUrl.pathname.match(/\.(js|css)(\?.*)?$/)) {
    event.respondWith(
      fetch(event.request).then(function (networkResponse) {
        if (networkResponse && networkResponse.ok) {
          var responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      }).catch(function () {
        return caches.match(event.request).then(function (cached) { return cached || Response.error(); });
      })
    );
    return;
  }

  // Images and static assets: cache-first, fallback to network then nothing
  if (requestUrl.pathname.match(/\.(png|jpg|jpeg|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot)(\?.*)?$/)) {
    event.respondWith(
      caches.match(event.request).then(function (cachedResponse) {
        if (cachedResponse) return cachedResponse;
        return fetch(event.request).then(function (networkResponse) {
          if (networkResponse && networkResponse.ok && networkResponse.status !== 206) {
            var responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then(function (cache) {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        });
      })
    );
  }
});
