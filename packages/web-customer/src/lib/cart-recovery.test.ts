import { finishCartRecovery, inspectCartRecovery, recoveryOwners } from './cart-recovery';
import type { CartItem } from '../store/cartStore';
const item = (id: string): CartItem => ({ cartItemId: id, productId: id, name: id, price: 1, quantity: 1, specialInstructions: '' });
const legacy = (id: string) => JSON.stringify({ version: 2, state: { restaurantId: 'r', serviceFee: 0, deliveryFee: 0, items: [item(id)] } });
let values: Map<string, string>;
let queue: Promise<unknown>;
function makeStore() {
  let cartModule!: typeof import('../store/cartStore');
  jest.isolateModules(() => { cartModule = require('../store/cartStore'); });
  const store = cartModule.useCartStore;
  const state = store.getState();
  return { store, api: { inspectLegacyOwners: state.inspectLegacyOwners, migrateLegacyOwner: state.migrateLegacyOwner, skipLegacyOwners: state.skipLegacyOwners, switchOwner: state.switchOwner, ownerKey: () => store.getState().ownerKey } };
}
beforeEach(() => {
  values = new Map(); queue = Promise.resolve();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_name: string, callback: () => unknown) => {
    const next = queue.then(callback, callback); queue = next; return next;
  } } } });
});
test('recupera visitante y cuenta autenticada y solicita elección sin exponer otra cuenta', async () => {
  values.set('sadel.customer.token', 'token');
  values.set('sadel.customer.user', JSON.stringify({ id: 'alice' }));
  values.set('sadel-cart-storage-v2.guest', legacy('visitante'));
  values.set('sadel-cart-storage-v2.user:alice', legacy('alice'));
  values.set('sadel-cart-storage-v2.user:bob', legacy('bob'));
  const { api } = makeStore();
  const session = { token: 'token', userId: 'alice' };
  const inspection = await inspectCartRecovery(api, session, () => true);
  expect(inspection).toEqual({ status: 'ready', owners: ['guest', 'user:alice'], unsafe: false });
  if (inspection.status !== 'ready') throw new Error('inspección fallida');
  const result = await finishCartRecovery(api, session, inspection.owners, true, () => true);
  expect(result).toMatchObject({ status: 'conflict', current: { items: [{ cartItemId: 'visitante' }] }, target: { items: [{ cartItemId: 'alice' }] } });
  const registry = JSON.parse(values.get('sadel-cart-storage-v3')!);
  expect(registry.owners['user:bob']).toBeUndefined();
  expect(values.get('sadel-cart-storage-v2.user:bob')).toBe(legacy('bob'));
  expect(values.get('sadel-cart-storage-v2.guest')).toBe(legacy('visitante'));
});
test('rechaza importación de otra cuenta, incluso si se solicitan dueños manipulados', async () => {
  const { api } = makeStore();
  expect(await finishCartRecovery(api, { token: 't', userId: 'alice' }, ['user:bob'], true, () => true)).toMatchObject({ status: 'error' });
  expect(values.has('sadel-cart-storage-v3')).toBe(false);
  expect(() => recoveryOwners({ token: 't', userId: null })).toThrow();
});
test('continuar sin recuperar conserva v2 y no vuelve a ofrecerlo tras usar v3', async () => {
  values.set('sadel-cart-storage-v2.guest', legacy('visitante'));
  const { api, store } = makeStore();
  const session = { token: '', userId: null };
  const inspection = await inspectCartRecovery(api, session, () => true);
  expect(inspection).toMatchObject({ owners: ['guest'] });
  await finishCartRecovery(api, session, ['guest'], false, () => true);
  expect(await inspectCartRecovery(api, session, () => true)).toMatchObject({ status: 'ready', owners: [] });
  await store.getState().addItem(item('nuevo'), 'r');
  expect(values.get('sadel-cart-storage-v2.guest')).toBe(legacy('visitante'));
});
test('si la sesión cambia durante la inspección, no se inicia la recuperación', async () => {
  values.set('sadel-cart-storage-v2.guest', legacy('visitante'));
  const { api } = makeStore();
  let current = true;
  const inspection = inspectCartRecovery(api, { token: '', userId: null }, () => current);
  current = false;
  expect(await inspection).toEqual({ status: 'cancelled' });
  expect(values.has('sadel-cart-storage-v3')).toBe(false);
});
test('historial v3 desconocido se informa sin importar', async () => {
  values.set('sadel-cart-storage-v3', JSON.stringify({ version: 3, owners: {} }));
  values.set('sadel-cart-storage-v2.guest', legacy('visitante'));
  const { api } = makeStore();
  expect(await inspectCartRecovery(api, { token: '', userId: null }, () => true)).toEqual({ status: 'ready', owners: [], unsafe: true });
  expect(values.get('sadel-cart-storage-v2.guest')).toBe(legacy('visitante'));
});
test('un reintento conserva el conflicto si visitante se importó antes de un fallo', async () => {
  values.set('sadel.customer.token', 'token');
  values.set('sadel.customer.user', JSON.stringify({ id: 'alice' }));
  values.set('sadel-cart-storage-v2.guest', legacy('visitante'));
  values.set('sadel-cart-storage-v2.user:alice', legacy('alice'));
  const { api } = makeStore();
  expect(await api.migrateLegacyOwner('guest')).toMatchObject({ status: 'imported' });
  const session = { token: 'token', userId: 'alice' };
  const inspection = await inspectCartRecovery(api, session, () => true);
  expect(inspection).toMatchObject({ owners: ['user:alice'] });
  if (inspection.status !== 'ready') throw new Error('inspección fallida');
  expect(await finishCartRecovery(api, session, inspection.owners, true, () => true)).toMatchObject({
    status: 'conflict', current: { items: [{ cartItemId: 'visitante' }] }, target: { items: [{ cartItemId: 'alice' }] },
  });
});
