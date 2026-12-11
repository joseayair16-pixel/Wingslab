import type { CartItem } from './cartStore';

type CartModule = typeof import('./cartStore');
function tab(): CartModule {
  let result!: CartModule;
  jest.isolateModules(() => { result = require('./cartStore') as CartModule; });
  return result;
}
const item = (id: string): CartItem => ({ cartItemId: id, productId: id, name: id, price: 10, quantity: 1, specialInstructions: '' });
let values: Map<string, string>;
let tail: Promise<unknown>;

beforeEach(() => {
  values = new Map();
  tail = Promise.resolve();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: (_name: string, callback: () => unknown) => {
      const next = tail.then(callback, callback);
      tail = next;
      return next;
    },
  } } });
});
function ids(owner = 'guest'): string[] {
  const raw = values.get('sadel-cart-storage-v3');
  return raw ? (JSON.parse(raw).owners[owner]?.items ?? []).map((entry: CartItem) => entry.cartItemId) : [];
}

test('adiciones simultáneas leen el último registro bajo el mismo lock', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  expect(await Promise.all([a.getState().addItem(item('a'), 'r'), b.getState().addItem(item('b'), 'r')])).toEqual([true, true]);
  expect(ids()).toEqual(['a', 'b']);
});
test('dos incrementos simultáneos de la misma línea conservan ambas pulsaciones', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  await a.getState().addItem(item('a'), 'r');
  expect(await Promise.all([
    a.getState().adjustItemQuantity('a', 1),
    b.getState().adjustItemQuantity('a', 1),
  ])).toEqual([true, true]);
  const registry = JSON.parse(values.get('sadel-cart-storage-v3')!);
  expect(registry.owners.guest.items[0].quantity).toBe(3);
});
test('vaciado obsoleto no borra una adición simultánea', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  const [added, cleared] = await Promise.all([a.getState().addItem(item('a'), 'r'), b.getState().clearCart()]);
  expect([added, cleared]).toEqual([true, false]);
  expect(ids()).toEqual(['a']);
  expect(b.getState().error).toBeTruthy();
});
test('vaciado previo y adición posterior se aplican sin perder la adición', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  expect(await Promise.all([a.getState().clearCart(), b.getState().addItem(item('a'), 'r')])).toEqual([true, true]);
  expect(ids()).toEqual(['a']);
});
test('sin locks o con escritura fallida no cambia ni memoria ni almacenamiento', async () => {
  const a = tab().useCartStore;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  expect(await a.getState().addItem(item('a'), 'r')).toBe(false);
  expect(a.getState().items).toEqual([]);
  expect(a.getState().error).toBeTruthy();
  expect(values.size).toBe(0);
});
test('un cambio de dueño conserva ambas entradas y detecta conflictos obsoletos', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  await a.getState().switchOwner('user:1');
  await a.getState().addItem(item('cuenta'), 'r');
  await b.getState().addItem(item('visitante'), 'r');
  const conflict = await b.getState().switchOwner('user:1');
  expect(conflict.status).toBe('conflict');
  if (conflict.status !== 'conflict') throw new Error('conflicto esperado');
  await a.getState().addItem(item('nuevo'), 'r');
  expect((await b.getState().switchOwner('user:1', 'current', conflict)).status).toBe('conflict');
  expect(ids('user:1')).toEqual(['cuenta', 'nuevo']);
  expect(ids()).toEqual(['visitante']);
});
test('fallos de escritura y registros corruptos no sustituyen datos', async () => {
  const a = tab().useCartStore;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: () => { throw new Error('cuota'); },
  } });
  expect(await a.getState().addItem(item('a'), 'r')).toBe(false);
  expect(a.getState().items).toEqual([]);
  expect(a.getState().error).toBeTruthy();
  values.set('sadel-cart-storage-v3', '{corrupto');
  expect(await a.getState().clearCart()).toBe(false);
  expect(values.get('sadel-cart-storage-v3')).toBe('{corrupto');
});
test('clearCart captura el dueño antes de esperar un cambio de cuenta encolado', async () => {
  const a = tab().useCartStore;
  await a.getState().addItem(item('guest'), 'r');
  const switching = a.getState().switchOwner('user:1');
  const clearing = a.getState().clearCart();
  expect((await switching).status).toBe('switched');
  expect(await clearing).toBe(false);
  expect(ids('user:1')).toEqual(['guest']);
  expect(a.getState().ownerKey).toBe('user:1');
  expect(a.getState().items.map(i => i.cartItemId)).toEqual(['guest']);
});
test('clearCartIfExpected no vacía otra identidad ni un carrito modificado', async () => {
  const a = tab().useCartStore; const b = tab().useCartStore;
  await a.getState().addItem(item('guest'), 'r');
  const expected = a.getState().items;
  await b.getState().addItem(item('nuevo'), 'r');
  expect(await a.getState().clearCartIfExpected('guest', expected)).toBe(false);
  expect(ids()).toEqual(['guest', 'nuevo']);
  await a.getState().switchOwner('user:1');
  expect(await a.getState().clearCartIfExpected('guest', expected)).toBe(false);
  expect(ids('user:1')).toEqual(['guest', 'nuevo']);
});
test('clearCartIfExpected limpia exactamente el carrito confirmado', async () => {
  const a = tab().useCartStore;
  await a.getState().addItem(item('a'), 'r');
  expect(await a.getState().clearCartIfExpected('guest', a.getState().items)).toBe(true);
  expect(ids()).toEqual([]);
});
test.each(['add', 'switch'] as const)('cambio de identidad mientras %s espera el lock no escribe ni expone el carrito anterior', async operation => {
  const a = tab().useCartStore;
  await a.getState().addItem(item('anterior'), 'r');
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: async (_name: string, callback: () => unknown) => { started(); await gate; return callback(); },
  } } });
  const before = values.get('sadel-cart-storage-v3');
  const pending = operation === 'add' ? a.getState().addItem(item('nuevo'), 'r') : a.getState().switchOwner('user:1');
  await entered;
  values.set('sadel.customer.token', 'sesion-nueva');
  values.set('sadel.customer.user', JSON.stringify({ id: 'otra' }));
  release();
  const result = await pending;
  if (operation === 'add') expect(result).toBe(false);
  else expect(result).toMatchObject({ status: 'error' });
  expect(values.get('sadel-cart-storage-v3')).toBe(before);
  expect(a.getState().items).toEqual([]);
  expect(a.getState().error).toMatch(/sesión cambió/);
});
test('mutación tras cambiar la sesión exige resolver primero el dueño', async () => {
  const a = tab().useCartStore;
  await a.getState().addItem(item('anterior'), 'r');
  values.set('sadel.customer.token', 'nueva');
  values.set('sadel.customer.user', JSON.stringify({ id: 'nueva' }));
  expect(await a.getState().addItem(item('nuevo'), 'r')).toBe(false);
  expect(ids()).toEqual(['anterior']);
  expect(a.getState().items).toEqual([]);
});
test('mutación encolada antes de cambiar de dueño no escribe en la cuenta nueva', async () => {
  const a = tab().useCartStore;
  await a.getState().addItem(item('guest'), 'r');
  const switching = a.getState().switchOwner('user:1');
  const adding = a.getState().addItem(item('tardio'), 'r');
  expect((await switching).status).toBe('switched');
  expect(await adding).toBe(false);
  expect(ids('user:1')).toEqual(['guest']);
});
