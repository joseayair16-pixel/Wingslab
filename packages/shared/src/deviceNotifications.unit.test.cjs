const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, 'deviceNotifications.ts'), 'utf8');
const mod = new Module('deviceNotifications');
mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, 'deviceNotifications.js');
const { savePendingDeviceUnpair, readPendingDeviceUnpair, clearPendingDeviceUnpair, flushPendingDeviceUnpair, revokeDevicePush, finishPushRegistration, readPushBinding, unsubscribeBrowserPush } = mod.exports;

beforeEach(() => {
  const map = new Map();
  let tail = Promise.resolve();
  Object.defineProperty(global, 'navigator', { configurable: true, value: { locks: {
    request: (_name, _options, fn) => {
      const next = tail.then(fn);
      tail = next.catch(() => {});
      return next;
    },
  } } });
  global.window = { crypto: webcrypto, localStorage: {
    get length() { return map.size; },
    key: index => [...map.keys()][index] ?? null,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  } };
});

test('conserva identificadores distintos y los reintenta sin credenciales', async () => {
  savePendingDeviceUnpair({ fcmToken: 'old' });
  savePendingDeviceUnpair({ fcmToken: 'new', endpoint: 'https://push.test/a' });
  const bodies = [];
  global.fetch = async (_, options) => {
    bodies.push(JSON.parse(options.body));
    assert.equal(options.headers.Authorization, undefined);
    return { ok: true };
  };
  assert.equal(await flushPendingDeviceUnpair('/api'), true);
  assert.deepEqual(bodies, [{ fcmToken: 'old' }, { fcmToken: 'new' }, { endpoint: 'https://push.test/a' }]);
  assert.equal(readPendingDeviceUnpair(), null);
});

test('un éxito no borra una desvinculación anterior pendiente', async () => {
  savePendingDeviceUnpair({ fcmToken: 'old' });
  await navigator.locks.request('sadel.pending_device_unpair.lock', { mode: 'exclusive' }, () => {});
  global.fetch = async () => ({ ok: true });
  await revokeDevicePush({ apiBase: '/api', fcmToken: 'other' });
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'old' });
});

test('no pierde una entrada agregada durante un reintento', async () => {
  savePendingDeviceUnpair({ fcmToken: 'old' });
  global.fetch = async () => {
    savePendingDeviceUnpair({ fcmToken: 'later' });
    return { ok: true };
  };
  await flushPendingDeviceUnpair('/api');
  await navigator.locks.request('sadel.pending_device_unpair.lock', { mode: 'exclusive' }, () => {});
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'later' });
});

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

test('serializa escritores de pestañas y limpieza mediante el mismo lock', async () => {
  const entered = deferred();
  const release = deferred();
  const barrier = navigator.locks.request('sadel.pending_device_unpair.lock', { mode: 'exclusive' }, async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  savePendingDeviceUnpair({ fcmToken: 'one' });
  savePendingDeviceUnpair({ endpoint: 'https://push.test/two' });
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'one' });
  release.resolve();
  await barrier;
  const bodies = [];
  global.fetch = async (_, options) => { bodies.push(JSON.parse(options.body)); return { ok: true }; };
  assert.equal(await flushPendingDeviceUnpair('/api'), true);
  assert.deepEqual(bodies, [{ fcmToken: 'one' }, { endpoint: 'https://push.test/two' }]);

  savePendingDeviceUnpair({ fcmToken: 'before-clear' });
  clearPendingDeviceUnpair();
  savePendingDeviceUnpair({ fcmToken: 'after-clear' });
  await navigator.locks.request('sadel.pending_device_unpair.lock', { mode: 'exclusive' }, () => {});
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'after-clear' });
});

test('flush en red serializa escrituras y otro flush sin perder la entrada nueva', async () => {
  savePendingDeviceUnpair({ fcmToken: 'old' });
  const entered = deferred();
  const release = deferred();
  const bodies = [];
  global.fetch = async (_, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    if (body.fcmToken === 'old') { entered.resolve(); await release.promise; }
    return { ok: true };
  };
  const first = flushPendingDeviceUnpair('/api');
  await entered.promise;
  savePendingDeviceUnpair({ fcmToken: 'new' });
  const second = flushPendingDeviceUnpair('/api');
  release.resolve();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.deepEqual(bodies, [{ fcmToken: 'old' }, { fcmToken: 'new' }]);
  assert.equal(readPendingDeviceUnpair(), null);
});

test('sin Web Locks las entradas son independientes y nunca se eliminan', async () => {
  global.navigator.locks = undefined;
  window.localStorage.setItem('sadel.pending_device_unpair', JSON.stringify({ fcmToken: 'legacy' }));
  savePendingDeviceUnpair({ fcmToken: 'one' });
  savePendingDeviceUnpair({ endpoint: 'https://push.test/two' });
  const entered = deferred();
  const release = deferred();
  const bodies = [];
  global.fetch = async (_, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    if (body.fcmToken === 'legacy') { entered.resolve(); await release.promise; }
    return { ok: true };
  };
  const flush = flushPendingDeviceUnpair('/api');
  await entered.promise;
  savePendingDeviceUnpair({ fcmToken: 'during' });
  clearPendingDeviceUnpair();
  release.resolve();
  assert.equal(await flush, false);
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'legacy' });
  assert.equal(window.localStorage.length, 4);
  assert.deepEqual(bodies, [{ fcmToken: 'legacy' }, { fcmToken: 'one' }, { endpoint: 'https://push.test/two' }]);
});

test('si falla el lock conserva entradas separadas y las procesa cuando se recupera', async () => {
  const locks = navigator.locks;
  navigator.locks = { request: async () => { throw new Error('lock unavailable'); } };
  global.fetch = async () => { throw new Error('offline'); };
  await revokeDevicePush({ apiBase: '/api', fcmToken: 'fallback', fcmBindingId: 'binding' });
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'fallback', fcmBindingId: 'binding' });
  clearPendingDeviceUnpair();
  await Promise.resolve();
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'fallback', fcmBindingId: 'binding' });
  navigator.locks = locks;
  const bodies = [];
  global.fetch = async (_, options) => { bodies.push(JSON.parse(options.body)); return { ok: true }; };
  assert.equal(await flushPendingDeviceUnpair('/api'), true);
  assert.deepEqual(bodies, [{ fcmToken: 'fallback', fcmBindingId: 'binding' }]);
  assert.equal(readPendingDeviceUnpair(), null);
});

test('migra el formato anterior y conserva fallos de red', async () => {
  window.localStorage.setItem('sadel.pending_device_unpair', JSON.stringify({ fcmToken: 'legacy', endpoint: 'https://push.test/old' }));
  global.fetch = async () => { throw new Error('offline'); };
  assert.equal(await flushPendingDeviceUnpair('/api'), false);
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'legacy', endpoint: 'https://push.test/old' });
});

test('reintenta cada generación de un mismo dispositivo sin mezclar identidades', async () => {
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  global.fetch = async () => { throw new Error('offline'); };
  await revokeDevicePush({ apiBase: '/api', fcmToken: 'same', fcmBindingId: first });
  await revokeDevicePush({ apiBase: '/api', fcmToken: 'same', fcmBindingId: second });
  const bodies = [];
  global.fetch = async (_, options) => { bodies.push(JSON.parse(options.body)); return { ok: true }; };
  await flushPendingDeviceUnpair('/api');
  assert.deepEqual(bodies, [
    { fcmToken: 'same', fcmBindingId: first },
    { fcmToken: 'same', fcmBindingId: second },
  ]);
});

for (const prefix of ['sadel.customer', 'sadel.restaurant']) for (const kind of ['web', 'fcm']) {
  test(`${prefix} ${kind}: respuesta antigua sin red no reemplaza la generación nueva`, async () => {
    const old = '11111111-1111-4111-8111-111111111111';
    const current = '22222222-2222-4222-8222-222222222222';
    const identifier = kind === 'web' ? 'https://push.example/device' : 'device';
    let reconciled = 0;
    window.dispatchEvent = () => { reconciled++; };
    window.localStorage.setItem(`${prefix}.token`, 'new');
    assert.equal(await finishPushRegistration({ apiBase: '/api', prefix, kind, identifier, authToken: 'new', bindingId: current }), true);
    global.fetch = async () => { throw new Error('offline'); };
    assert.equal(await finishPushRegistration({ apiBase: '/api', prefix, kind, identifier, authToken: 'old', bindingId: old }), false);
    assert.equal(readPushBinding(prefix, kind, identifier), current);
    assert.equal(reconciled, 1);
    assert.deepEqual(readPendingDeviceUnpair(), kind === 'web'
      ? { endpoint: identifier, endpointBindingId: old }
      : { fcmToken: identifier, fcmBindingId: old });
  });
}

for (const kind of ['web', 'fcm']) {
  test(`identidad inyectada ${kind}: vigente y obsoleta sin leer token local`, async () => {
    const prefix = 'sadel.restaurant';
    const identifier = kind === 'web' ? 'https://push.example/device' : 'device';
    const old = '11111111-1111-4111-8111-111111111111';
    const current = '22222222-2222-4222-8222-222222222222';
    const getItem = window.localStorage.getItem;
    window.localStorage.getItem = key => {
      assert.notEqual(key, `${prefix}.token`);
      return getItem(key);
    };
    const requests = [];
    global.fetch = async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return { ok: true };
    };
    let reconciled = 0;
    window.dispatchEvent = () => { reconciled++; };
    const base = { apiBase: '/api', prefix, kind, identifier, authToken: 'unused' };
    assert.equal(await finishPushRegistration({ ...base, bindingId: current, isSessionCurrent: () => true }), true);
    assert.equal(await finishPushRegistration({ ...base, bindingId: old, isSessionCurrent: () => false }), false);
    assert.equal(readPushBinding(prefix, kind, identifier), current);
    assert.deepEqual(requests, [{
      url: '/api/notifications/unpair',
      body: kind === 'web' ? { endpoint: identifier, endpointBindingId: old } : { fcmToken: identifier, fcmBindingId: old },
    }]);
    assert.equal(reconciled, 1);
  });
}

test('verificación desconocida no publica, revoca ni reconcilia', async () => {
  const prefix = 'sadel.restaurant';
  const identifier = 'device';
  const current = '22222222-2222-4222-8222-222222222222';
  const base = { apiBase: '/api', prefix, kind: 'fcm', identifier, authToken: 'unused', bindingId: current };
  global.fetch = async () => { assert.fail('no debe revocar'); };
  window.dispatchEvent = () => { assert.fail('no debe reconciliar'); };
  await finishPushRegistration({ ...base, isSessionCurrent: () => true });
  for (const isSessionCurrent of [() => { throw new Error('unavailable'); }, () => undefined, () => Promise.resolve(false)]) {
    assert.equal(await finishPushRegistration({ ...base, isSessionCurrent }), false);
    assert.equal(readPushBinding(prefix, 'fcm', identifier), current);
  }
  assert.equal(readPendingDeviceUnpair(), null);
});

test('identidad obsoleta sin binding válido no revoca por posesión', async () => {
  global.fetch = async () => { assert.fail('no debe revocar sin generación exacta'); };
  window.dispatchEvent = () => {};
  for (const bindingId of [null, '', 'invalid']) {
    assert.equal(await finishPushRegistration({
      apiBase: '/api', prefix: 'sadel.restaurant', kind: 'fcm', identifier: 'device',
      authToken: 'unused', bindingId, isSessionCurrent: () => false,
    }), false);
  }
  assert.equal(readPendingDeviceUnpair(), null);
});

test('unsubscribeBrowserPush desuscribe el endpoint del navegador al cerrar sesión', async () => {
  let unsubscribed = false;
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: {
            getSubscription: async () => ({
              unsubscribe: async () => { unsubscribed = true; return true; },
            }),
          },
        }),
      },
    },
  });
  assert.equal(await unsubscribeBrowserPush(), true);
  assert.equal(unsubscribed, true);
});

test('unsubscribeBrowserPush no falla si no hay service worker o suscripción', async () => {
  Object.defineProperty(global, 'navigator', { configurable: true, value: {} });
  assert.equal(await unsubscribeBrowserPush(), false);
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: { getSubscription: async () => null },
        }),
      },
    },
  });
  assert.equal(await unsubscribeBrowserPush(), true);
});
