/**
 * Aislamiento del carrito por identidad en el almacenamiento real del store.
 * El carrito legado (`sadel-cart-storage`) es ambiguo: no se lee ni se borra.
 */
import type { CartItem } from './cartStore';

const cartOwnerMemory: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => cartOwnerMemory[key] ?? null,
    setItem: (key: string, value: string) => { cartOwnerMemory[key] = String(value); },
    removeItem: (key: string) => { delete cartOwnerMemory[key]; },
    clear: () => { Object.keys(cartOwnerMemory).forEach((key) => delete cartOwnerMemory[key]); },
  },
  writable: true,
  configurable: true,
});

Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_name: string, callback: () => unknown) => Promise.resolve().then(callback) } } });

const USER_OWNER = 'user:customer-1';
const USER_STORAGE_KEY = USER_OWNER;
const LEGACY_KEY = 'sadel-cart-storage';

type Store = typeof import('./cartStore');

function loadStore(): Store {
  jest.resetModules();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('./cartStore') as Store;
}

function item(id: string, name: string): CartItem {
  return { cartItemId: id, productId: `prod-${id}`, name, price: 50, quantity: 1, specialInstructions: '' };
}

function seedCart(owner: string, items: ReturnType<typeof item>[]) {
  if (owner === LEGACY_KEY) {
    cartOwnerMemory[owner] = JSON.stringify({ state: { restaurantId: 'rest-1', serviceFee: 0, deliveryFee: 0, items }, version: 2 });
    return;
  }
  const registry = cartOwnerMemory['sadel-cart-storage-v3'] ? JSON.parse(cartOwnerMemory['sadel-cart-storage-v3']) : { version: 3, owners: {}, migration: {} };
  registry.owners[owner] = { restaurantId: 'rest-1', serviceFee: 0, deliveryFee: 0, items };
  cartOwnerMemory['sadel-cart-storage-v3'] = JSON.stringify(registry);
}
function readCart(owner: string) {
  return cartOwnerMemory['sadel-cart-storage-v3'] ? (JSON.parse(cartOwnerMemory['sadel-cart-storage-v3']).owners[owner]?.items ?? []) as CartItem[] : [];
}

beforeEach(() => {
  Object.keys(cartOwnerMemory).forEach((key) => delete cartOwnerMemory[key]);
});

describe('cartStore.switchOwner', () => {
  it('traslada el carrito del visitante a la cuenta nueva y elimina la copia de visitante', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');

    expect(await useCartStore.getState().switchOwner(USER_OWNER)).toMatchObject({ status: 'switched', kept: 'current' });

    expect(useCartStore.getState().ownerKey).toBe(USER_OWNER);
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['guest-1']);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['guest-1']);
    expect(readCart('guest')).toEqual([]);
  });

  it('al cerrar sesión muestra el carrito de visitante y conserva el de la cuenta', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    await useCartStore.getState().switchOwner(USER_OWNER);
    await useCartStore.getState().addItem(item('account-1', 'Cuenta'), 'rest-1');

    expect(await useCartStore.getState().switchOwner('guest')).toMatchObject({ status: 'switched', kept: 'target' });
    expect(useCartStore.getState().items).toEqual([]);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['guest-1', 'account-1']);

    await useCartStore.getState().switchOwner(USER_OWNER);
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['guest-1', 'account-1']);
  });

  it('no combina ni cambia nada si hay productos en ambos carritos', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);

    expect(await useCartStore.getState().switchOwner(USER_OWNER)).toMatchObject({ status: 'conflict' });
    expect(useCartStore.getState().ownerKey).toBe('guest');
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['guest-1']);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['account-1']);
  });

  it('mantiene el conflicto después de recargar con sesión iniciada', async () => {
    cartOwnerMemory['sadel.customer.token'] = 'token';
    cartOwnerMemory['sadel.customer.user'] = JSON.stringify({ id: 'customer-1' });
    seedCart('guest', [item('guest-1', 'Visitante')]);
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);
    const { useCartStore } = loadStore();

    expect(useCartStore.getState().ownerKey).toBe('guest');
    expect(await useCartStore.getState().switchOwner(USER_OWNER)).toMatchObject({
      status: 'conflict', previousOwner: 'guest', owner: USER_OWNER,
    });
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['account-1']);
  });

  it('conserva el de la cuenta cuando el usuario lo elige', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);

    expect(await useCartStore.getState().switchOwner(USER_OWNER, 'target', await useCartStore.getState().switchOwner(USER_OWNER) as Extract<import('./cartStore').CartOwnerSwitchResult, { status: 'conflict' }>)).toMatchObject({ status: 'switched', kept: 'target' });
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['account-1']);
    expect(readCart('guest')).toEqual([]);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['account-1']);
  });

  it('conserva el del visitante cuando el usuario lo elige', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);

    expect(await useCartStore.getState().switchOwner(USER_OWNER, 'current', await useCartStore.getState().switchOwner(USER_OWNER) as Extract<import('./cartStore').CartOwnerSwitchResult, { status: 'conflict' }>)).toMatchObject({ status: 'switched', kept: 'current' });
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['guest-1']);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['guest-1']);
    expect(readCart('guest')).toEqual([]);
  });

  it('ignora y conserva el carrito legado sin dueño', async () => {
    seedCart(LEGACY_KEY, [item('legacy-1', 'Ambiguo')]);
    const { useCartStore } = loadStore();

    expect(useCartStore.getState().items).toEqual([]);
    await useCartStore.getState().switchOwner(USER_OWNER);
    expect(useCartStore.getState().items).toEqual([]);
    expect(cartOwnerMemory[LEGACY_KEY]).toContain('legacy-1');
  });

  it('no permite que un carrito de otra cuenta se mezcle al cambiar de cuenta', async () => {
    const { useCartStore } = loadStore();
    const otherOwner = 'user:customer-2';
    seedCart(otherOwner, [item('other-1', 'Otra cuenta')]);
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);

    await useCartStore.getState().switchOwner(USER_OWNER);
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['account-1']);

    await useCartStore.getState().switchOwner(otherOwner);
    expect(useCartStore.getState().items.map((entry) => entry.cartItemId)).toEqual(['other-1']);
    expect(readCart(USER_STORAGE_KEY).map((entry) => entry.cartItemId)).toEqual(['account-1']);
  });

  it('vuelve a pedir la elección si otra pestaña modificó el destino', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    seedCart(USER_STORAGE_KEY, [item('account-1', 'Cuenta')]);
    const conflict = await useCartStore.getState().switchOwner(USER_OWNER);
    if (conflict.status !== 'conflict') throw new Error('Se esperaba conflicto');
    seedCart(USER_STORAGE_KEY, [item('account-2', 'Cuenta actualizada')]);
    expect(await useCartStore.getState().switchOwner(USER_OWNER, 'current', conflict)).toMatchObject({
      status: 'conflict', target: { items: [{ cartItemId: 'account-2' }] },
    });
    expect(readCart(USER_STORAGE_KEY)[0].cartItemId).toBe('account-2');
  });

  it('conserva la copia visitante si falla la escritura del destino', async () => {
    const { useCartStore } = loadStore();
    await useCartStore.getState().addItem(item('guest-1', 'Visitante'), 'rest-1');
    const original = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => { throw new Error('quota'); };
    try {
      await useCartStore.getState().switchOwner(USER_OWNER);
      expect(readCart('guest')[0].cartItemId).toBe('guest-1');
    } finally {
      localStorage.setItem = original;
    }
  });
});
