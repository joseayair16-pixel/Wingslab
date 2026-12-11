const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');

const source = fs.readFileSync(require('node:path').join(__dirname, 'incomingRoute.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const mod = new Module('incomingRoute');
mod._compile(compiled, 'incomingRoute.js');
const { fetchIncomingRoute, loadIncomingRoute } = mod.exports;
const origin = { lat: 19, lng: -99 };
const destination = { lat: 19.01, lng: -99.01 };

test('uses real road distance even when Google returns no polyline', async () => {
  const google = { maps: { importLibrary: async () => ({ Route: { computeRoutes: async () => ({ routes: [{ distanceMeters: 1234 }] }) } }) } };
  assert.deepEqual(await fetchIncomingRoute(google, origin, destination), { distanceMeters: 1234, path: [] });
});

test('falls back to Directions road distance when Routes fails', async () => {
  const google = { maps: { importLibrary: async () => { throw new Error('Routes disabled'); }, DirectionsService: class { async route() { return { routes: [{ legs: [{ distance: { value: 500 } }, { distance: { value: 700 } }], overview_path: [origin, destination] }] }; } } } };
  assert.deepEqual(await fetchIncomingRoute(google, origin, destination), { distanceMeters: 1200, path: [origin, destination] });
});

test('reports failure instead of inventing distance', async () => {
  const google = { maps: { importLibrary: async () => ({ Route: { computeRoutes: async () => ({ routes: [] }) }, DirectionsService: class { async route() { return { routes: [] }; } } }) } };
  const warn = console.warn;
  console.warn = () => {};
  try { await assert.rejects(fetchIncomingRoute(google, origin, destination), /No se pudo calcular/); } finally { console.warn = warn; }
});

test('falls back when the modern route request never settles', async () => {
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const timers = new Map();
  let nextId = 0;
  global.setTimeout = (fn) => { const id = ++nextId; timers.set(id, fn); return id; };
  global.clearTimeout = (id) => timers.delete(id);
  try {
    const google = { maps: {
      importLibrary: async () => ({ Route: { computeRoutes: () => new Promise(() => {}) } }),
      DirectionsService: class { async route() { return { routes: [{ legs: [{ distance: { value: 42 } }] }] }; } },
    } };
    const result = fetchIncomingRoute(google, origin, destination);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    assert.deepEqual(await result, { distanceMeters: 42, path: [] });
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
});

test('rejects negative legacy leg distances even if their sum is positive', async () => {
  const google = { maps: {
    importLibrary: async () => { throw new Error('unavailable'); },
    DirectionsService: class { async route() { return { routes: [{ legs: [{ distance: { value: -5 } }, { distance: { value: 20 } }] }] }; } },
  } };
  const warn = console.warn;
  console.warn = () => {};
  try { await assert.rejects(fetchIncomingRoute(google, origin, destination)); } finally { console.warn = warn; }
});

test('retries a transient first failure automatically and returns road distance', async () => {
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const timers = new Map();
  let nextId = 0;
  global.setTimeout = (fn, delay) => {
    const id = ++nextId;
    if (delay === 700 || delay === 1800) queueMicrotask(fn);
    else timers.set(id, fn);
    return id;
  };
  global.clearTimeout = (id) => timers.delete(id);
  let attempts = 0;
  const google = { maps: { importLibrary: async () => ({ Route: { computeRoutes: async () => ({ routes: [{ distanceMeters: 1370, path: [origin, destination] }] }) } }) } };
  try {
    const result = await loadIncomingRoute(async () => ++attempts === 1 ? null : google, origin, destination, new AbortController().signal);
    assert.equal(attempts, 2);
    assert.equal(result.route.distanceMeters, 1370);
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
});

test('cancelling the modal stops automatic retries', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const result = loadIncomingRoute(async () => { attempts++; return null; }, origin, destination, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(result, /cancelada/);
  assert.equal(attempts, 1);
});
