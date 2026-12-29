const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadHandlers(overrides = {}, globals = {}) {
  const handlers = {};
  const self = {
    location: { origin: 'https://customer.wingslab.example' },
    addEventListener: (name, handler) => { handlers[name] = handler; },
    ...overrides,
  };
  const source = fs.readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8');
  const context = { self, URL, Response, AbortSignal, console, atob: globalThis.atob, ...globals };
  vm.runInNewContext(source, context);
  handlers.reportSubscription = context.reportSubscriptionToBackend;
  handlers.rememberWorkerBinding = context.rememberWorkerBinding;
  handlers.flushWorkerUnpairs = context.flushWorkerUnpairs;
  handlers.resubscribeInServiceWorker = context.resubscribeInServiceWorker;
  return handlers;
}

test('push replaces legacy branding but preserves custom images and payload data', async () => {
  for (const [icon, badge, expectedIcon, expectedBadge] of [
    [undefined, undefined, '/wingslab-oficial-192.png', '/wingslab-oficial-192.png'],
    ['/app-icon-192.png?v=1', '/badge.png', '/wingslab-oficial-192.png', '/wingslab-oficial-192.png'],
    ['https://example.com/custom.png', '/custom.png', 'https://example.com/custom.png', '/custom.png'],
  ]) {
    let shown;
    const { push } = loadHandlers({ registration: {
      async showNotification(title, options) { shown = { title, options }; },
    } });
    let completed;
    push({ data: { json: () => ({ icon, badge, data: { orderId: '123' } }) }, waitUntil: (p) => { completed = p; } });
    await completed;
    assert.equal(shown.options.icon, expectedIcon);
    assert.equal(shown.options.badge, expectedBadge);
    assert.equal(shown.options.data.orderId, '123');
  }
});

test('worker journals a late generation while offline and retries without deleting newer entries', async () => {
  const records = new Map([['push', { token: 'new-session' }]]);
  function database() {
    return {
      close() {},
      transaction() {
        const tx = {};
        const store = {
          get(key) {
            const request = { result: records.get(key) };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
          getAllKeys() { return { result: [...records.keys()].sort() }; },
          getAll() { return { result: [...records.keys()].sort().map(key => records.get(key)) }; },
          put(value, key) { records.set(key, value); },
          delete(key) { records.delete(key); },
        };
        tx.objectStore = () => store;
        setImmediate(() => tx.oncomplete?.());
        return tx;
      },
    };
  }
  let online = false;
  const bodies = [];
  const handlers = loadHandlers({}, {
    indexedDB: { open() {
      const request = { result: database() };
      queueMicrotask(() => request.onsuccess());
      return request;
    } },
    fetch: async (_, options) => {
      bodies.push(JSON.parse(options.body));
      if (!online) throw Error('offline');
      return new Response('{}', { status: 200 });
    },
  });
  const old = '11111111-1111-4111-8111-111111111111';
  const newer = '22222222-2222-4222-8222-222222222222';
  assert.equal(await handlers.rememberWorkerBinding('old-session', 'https://push.example/old', old), false);
  await handlers.flushWorkerUnpairs();
  assert.ok(records.has(`pending-unpair:${old}`));
  assert.equal(await handlers.rememberWorkerBinding('old-session', 'https://push.example/new', newer), false);
  online = true;
  await handlers.flushWorkerUnpairs();
  assert.equal(records.has(`pending-unpair:${old}`), false);
  assert.equal(records.has(`pending-unpair:${newer}`), false);
  assert.equal(bodies.at(-1).endpointBindingId, newer);
});

test('customer worker never intercepts private API requests for offline cache fallback', () => {
  const fetchHandler = loadHandlers().fetch;
  let responsePromise;
  fetchHandler({
    request: {
      url: 'https://customer.wingslab.example/api/me/pedidos?page=1',
      method: 'GET',
      mode: 'cors',
    },
    respondWith: (promise) => { responsePromise = promise; },
  });
  assert.equal(responsePromise, undefined);
});

test('rotated subscription retries HTTP 503 but not HTTP 401', async () => {
  for (const [statuses, expected, calls] of [[[503, 200], true, 2], [[401], false, 1]]) {
    let requests = 0;
    const { reportSubscription } = loadHandlers({}, {
      indexedDB: { open() {
        const request = { result: {
          close() {},
          transaction: () => {
            const transaction = { objectStore: () => ({ get() {
            const read = { result: { token: 'test-session' } };
            queueMicrotask(() => { read.onsuccess(); queueMicrotask(() => transaction.oncomplete?.()); });
            return read;
            }, put() {} }) };
            return transaction;
          },
        } };
        queueMicrotask(() => request.onsuccess());
        return request;
      } },
      fetch: async () => {
        const status = statuses[requests++];
        return new Response(status === 200 ? JSON.stringify({ bindingId: '11111111-1111-4111-8111-111111111111' }) : null, { status });
      },
      setTimeout: queueMicrotask,
    });
    const subscription = { endpoint: 'https://push.example/test', toJSON: () => ({ keys: { p256dh: 'test', auth: 'test' } }) };
    assert.equal(await reportSubscription(subscription, 'test-session'), expected);
    assert.equal(requests, calls);
  }
});

test('customer worker leaves timestamped Next development assets to the browser', () => {
  const fetchHandler = loadHandlers().fetch;
  let intercepted = false;
  fetchHandler({
    request: {
      url: 'http://127.0.0.1:3103/_next/static/chunks/main-app.js?v=123',
      method: 'GET',
      mode: 'cors',
    },
    respondWith: () => { intercepted = true; },
  });
  assert.equal(intercepted, false);
});

test('customer worker does not precache reparto routes in its own scope', async () => {
  const cached = [];
  const { install } = loadHandlers({ skipWaiting: () => {} }, {
    caches: {
      open: async () => ({
        add: async (url) => { cached.push(url); },
      }),
    },
  });
  let completed;
  install({ waitUntil: (promise) => { completed = promise; } });
  await completed;

  assert.ok(cached.includes('/'));
  assert.ok(!cached.includes('/reparto'));
  assert.ok(!cached.includes('/reparto/manifest.webmanifest'));
});

test('driver-scope worker precaches only its own PWA shell and manifest', async () => {
  const cached = [];
  const { install } = loadHandlers({
    registration: { scope: 'https://customer.wingslab.example/reparto' },
    skipWaiting: () => {},
  }, {
    caches: {
      open: async () => ({
        add: async (url) => { cached.push(url); },
      }),
    },
  });
  let completed;
  install({ waitUntil: (promise) => { completed = promise; } });
  await completed;

  assert.ok(cached.includes('/reparto'));
  assert.ok(cached.includes('/reparto/manifest.webmanifest'));
  assert.ok(!cached.includes('/'));
});

test('customer-scope worker leaves reparto navigations to the browser redirect', () => {
  const { fetch: fetchHandler } = loadHandlers();
  let intercepted = false;
  fetchHandler({
    request: {
      url: 'https://customer.wingslab.example/reparto/ver/valid-delivery-token',
      method: 'GET',
      mode: 'navigate',
    },
    respondWith: () => { intercepted = true; },
  });
  assert.equal(intercepted, false);
});

test('offline driver deep links fall back to the canonical driver entry, not customer home', async () => {
  const driverEntry = new Response('driver-entry');
  const { fetch: fetchHandler } = loadHandlers({
    registration: { scope: 'https://customer.wingslab.example/reparto' },
  }, {
    fetch: async () => { throw new Error('offline'); },
    caches: {
      match: async (url) => (url === '/reparto' ? driverEntry : null),
    },
  });
  let responsePromise;
  fetchHandler({
    request: {
      url: 'https://customer.wingslab.example/reparto/ver/valid-delivery-token',
      method: 'GET',
      mode: 'navigate',
    },
    respondWith: (promise) => { responsePromise = promise; },
  });

  assert.equal(await responsePromise, driverEntry);
});

test('customer worker displays one order notification and preserves its destination', async () => {
  const shown = [];
  const { push } = loadHandlers({ registration: {
    async showNotification(title, options) { shown.push({ title, options }); },
  } });
  let completed;
  push({
    data: { json: () => ({ title: 'Pedido listo', tag: 'ready-123', data: { orderId: '123' } }) },
    waitUntil: (promise) => { completed = promise; },
  });
  assert.ok(completed);
  await completed;
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, 'Pedido listo');
  assert.equal(shown[0].options.tag, 'ready-123');
  assert.equal(shown[0].options.data.orderId, '123');
  assert.equal(shown[0].options.data.url, '/?orderId=123');
  assert.equal(shown[0].options.renotify, true);
  assert.equal(shown[0].options.requireInteraction, false);
  assert.equal(typeof shown[0].options.timestamp, 'number');
});

test('customer worker ignores silent probe pushes', async () => {
  const shown = [];
  const { push } = loadHandlers({ registration: {
    async showNotification(title, options) { shown.push({ title, options }); },
  } });
  let completed;
  push({
    data: { json: () => ({ title: 'WingsLab', body: '', tag: 'sadel-push-probe', data: { probe: true } }) },
    waitUntil: (promise) => { completed = promise; },
  });
  await completed;
  assert.equal(shown.length, 0);
});

test('worker queues a failed rotated subscription and flushes it on the next push', async () => {
  const records = new Map([['push', { token: 'session-token', vapidKey: 'test', endpoint: 'https://push.example/old' }]]);
  function database() {
    return {
      close() {},
      transaction() {
        const tx = {};
        const store = {
          get(key) {
            const request = { result: records.get(key) };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
          getAllKeys() { return { result: [...records.keys()].sort() }; },
          getAll() { return { result: [...records.keys()].sort().map(key => records.get(key)) }; },
          put(value, key) { records.set(key, value); },
          delete(key) { records.delete(key); },
        };
        tx.objectStore = () => store;
        setImmediate(() => tx.oncomplete?.());
        return tx;
      },
    };
  }
  let online = false;
  const bodies = [];
  const handlers = loadHandlers({}, {
    indexedDB: { open() {
      const request = { result: database() };
      queueMicrotask(() => request.onsuccess());
      return request;
    } },
    fetch: async (_, options) => {
      bodies.push(JSON.parse(options.body));
      if (!online) throw Error('offline');
      return new Response(JSON.stringify({ bindingId: '11111111-1111-4111-8111-111111111111' }), { status: 200 });
    },
    setTimeout: queueMicrotask,
    clients: { matchAll: async () => [] },
  });
  const rotated = {
    endpoint: 'https://push.example/rotated',
    toJSON: () => ({ keys: { p256dh: 'new-key', auth: 'new-auth' } }),
  };
  await handlers.resubscribeInServiceWorker(0, rotated);
  assert.equal(records.get('pending-subscription').endpoint, rotated.endpoint);

  online = true;
  let completed;
  handlers.push({
    data: { json: () => ({ data: { probe: true } }) },
    waitUntil: (promise) => { completed = promise; },
  });
  await completed;
  assert.equal(records.has('pending-subscription'), false);
  assert.equal(bodies.at(-1).endpoint, rotated.endpoint);
  assert.equal(records.get('push').endpoint, rotated.endpoint);
});
