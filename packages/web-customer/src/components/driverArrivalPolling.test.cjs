const assert = require('node:assert/strict');
const test = require('node:test');
const { startDriverArrivalPolling } = require('./driverArrivalPolling.ts');

function fixture(visibilityState = 'visible') {
  let listener;
  let nextId = 0;
  const tasks = new Map();
  const doc = {
    visibilityState,
    addEventListener(name, fn) { assert.equal(name, 'visibilitychange'); listener = fn; },
    removeEventListener(name, fn) { assert.equal(fn, listener); listener = undefined; },
  };
  const timers = {
    setTimeout(fn, delay) { assert.equal(delay, 30_000); tasks.set(++nextId, fn); return nextId; },
    clearTimeout(id) { tasks.delete(id); },
  };
  return {
    doc, timers, tasks,
    visibility(value) { doc.visibilityState = value; listener?.(); },
    tick() { const [id, fn] = tasks.entries().next().value; tasks.delete(id); fn(); },
    hasListener() { return Boolean(listener); },
  };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test('consulta inicialmente, cada 30 segundos y pausa al ocultar', async () => {
  const f = fixture();
  let calls = 0;
  const stop = startDriverArrivalPolling(async () => { calls++; }, f.doc, f.timers);
  await flush();
  assert.equal(calls, 1);
  assert.equal(f.tasks.size, 1);
  f.tick();
  await flush();
  assert.equal(calls, 2);
  f.visibility('hidden');
  assert.equal(f.tasks.size, 0);
  f.visibility('visible');
  await flush();
  assert.equal(calls, 3);
  stop();
  assert.equal(f.tasks.size, 0);
  assert.equal(f.hasListener(), false);
});

test('inicia oculto sin consultar y recupera al mostrarse', async () => {
  const f = fixture('hidden');
  let calls = 0;
  const stop = startDriverArrivalPolling(async () => { calls++; }, f.doc, f.timers);
  assert.equal(calls, 0);
  f.visibility('visible');
  await flush();
  assert.equal(calls, 1);
  stop();
});

test('al volver durante una solicitud espera y realiza una recuperación, sin solaparse', async () => {
  const f = fixture();
  let calls = 0;
  let resolve;
  const stop = startDriverArrivalPolling(() => {
    calls++;
    return calls === 1 ? new Promise((done) => { resolve = done; }) : Promise.resolve();
  }, f.doc, f.timers);
  f.visibility('hidden');
  f.visibility('visible');
  assert.equal(calls, 1);
  resolve();
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.tasks.size, 1);
  stop();
});

test('detener durante una solicitud impide nuevas consultas', async () => {
  const f = fixture();
  let resolve;
  const stop = startDriverArrivalPolling(() => new Promise((done) => { resolve = done; }), f.doc, f.timers);
  f.visibility('hidden');
  f.visibility('visible');
  stop();
  resolve();
  await flush();
  assert.equal(f.tasks.size, 0);
  assert.equal(f.hasListener(), false);
});

test('un fallo de consulta no interrumpe los reintentos ni genera un rechazo sin manejar', async () => {
  const f = fixture();
  let calls = 0;
  const stop = startDriverArrivalPolling(async () => {
    calls++;
    if (calls === 1) throw new Error('fallo transitorio');
  }, f.doc, f.timers);
  await flush();
  assert.equal(f.tasks.size, 1);
  f.tick();
  await flush();
  assert.equal(calls, 2);
  stop();
});

test('varios cambios de visibilidad durante una consulta se agrupan en una recuperación', async () => {
  const f = fixture();
  let calls = 0;
  let resolve;
  const stop = startDriverArrivalPolling(() => {
    calls++;
    return calls === 1 ? new Promise((done) => { resolve = done; }) : Promise.resolve();
  }, f.doc, f.timers);
  f.visibility('hidden');
  f.visibility('visible');
  f.visibility('hidden');
  f.visibility('visible');
  resolve();
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.tasks.size, 1);
  stop();
});
