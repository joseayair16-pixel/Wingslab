import type { CartItem } from './cartStore';
const key = 'sadel-cart-storage-v3';
const oldKey = 'sadel-cart-storage-v2.guest';
const legacy = (id: string) => JSON.stringify({ version: 2, state: { restaurantId: 'r', serviceFee: 1, deliveryFee: 2, items: [item(id)] } });
const item = (id: string): CartItem => ({ cartItemId: id, productId: id, name: id, price: 1, quantity: 1, specialInstructions: '' });
let values: Map<string, string>;
let queue: Promise<unknown>;
function tab() {
  let cartModule!: typeof import('./cartStore');
  jest.isolateModules(() => { cartModule = require('./cartStore'); });
  return cartModule.useCartStore;
}
beforeEach(() => {
  values = new Map(); queue = Promise.resolve();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_name: string, callback: () => unknown) => {
    const next = queue.then(callback, callback); queue = next; return next;
  } } } });
});
test('importación explícita atómica única, conservando v2 ante escrituras antiguas', async () => {
  values.set(oldKey, legacy('original'));
  const a = tab(); const b = tab();
  expect(await Promise.all([a.getState().migrateLegacyOwner('guest'), b.getState().migrateLegacyOwner('guest')])).toEqual([{ status: 'imported' }, { status: 'already-handled' }]);
  expect(values.get(oldKey)).toBe(legacy('original'));
  values.set(oldKey, legacy('escritura-tardia'));
  expect(await a.getState().clearCart()).toBe(true);
  expect(await b.getState().migrateLegacyOwner('guest')).toEqual({ status: 'already-handled' });
  expect(JSON.parse(values.get(key)!).owners.guest.items).toEqual([]);
  expect(values.get(oldKey)).toBe(legacy('escritura-tardia'));
});
test('no resucita al visitante trasladado, ni importa una clave ausente más tarde', async () => {
  values.set(oldKey, legacy('viejo'));
  const a = tab();
  await a.getState().migrateLegacyOwner('guest');
  await a.getState().switchOwner('user:1');
  expect(await a.getState().migrateLegacyOwner('guest')).toEqual({ status: 'already-handled' });
  expect(JSON.parse(values.get(key)!).owners.guest).toBeUndefined();
  expect(await a.getState().migrateLegacyOwner('user:2')).toEqual({ status: 'absent' });
  values.set('sadel-cart-storage-v2.user:2', legacy('tardio'));
  expect(await a.getState().migrateLegacyOwner('user:2')).toEqual({ status: 'already-handled' });
});
test('no importa sobre v3 existente ni con historial v3 desconocido', async () => {
  values.set(key, JSON.stringify({ version: 3, owners: {} }));
  values.set(oldKey, legacy('viejo'));
  const a = tab();
  expect(await a.getState().migrateLegacyOwner('guest')).toEqual({ status: 'unsafe-history' });
  expect(JSON.parse(values.get(key)!).owners).toEqual({});
});
test('v2 corrupto y fallos de escritura no marcan ni alteran la fuente', async () => {
  values.set(oldKey, '{mal');
  const a = tab();
  expect((await a.getState().migrateLegacyOwner('guest')).status).toBe('error');
  expect(values.get(oldKey)).toBe('{mal');
  expect(values.has(key)).toBe(false);
  values.set(oldKey, legacy('valido'));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: () => { throw new Error('cuota'); },
  } });
  expect((await a.getState().migrateLegacyOwner('guest')).status).toBe('error');
  expect(values.get(oldKey)).toBe(legacy('valido'));
  expect(values.has(key)).toBe(false);
  expect(a.getState().items).toEqual([]);
});
