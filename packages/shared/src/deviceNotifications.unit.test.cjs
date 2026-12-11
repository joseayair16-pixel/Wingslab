const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');

const source = fs.readFileSync(path.join(__dirname, 'deviceNotifications.ts'), 'utf8');
const mod = new Module('deviceNotifications');
mod._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, 'deviceNotifications.js');
const { savePendingDeviceUnpair, readPendingDeviceUnpair, flushPendingDeviceUnpair, revokeDevicePush, finishPushRegistration, readPushBinding } = mod.exports;

beforeEach(() => {
  const map = new Map();
  global.window = { localStorage: {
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
  assert.deepEqual(readPendingDeviceUnpair(), { fcmToken: 'later' });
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
