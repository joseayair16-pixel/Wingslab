import { create } from 'zustand';
import { GUEST_CART_OWNER, cartOwnerForUser, cartStorageKey, planCartOwnerSwitch } from '../lib/cart-owner';
import { transactCart } from '../lib/cart-transaction';
import { createCartIndexedDbLock } from '../lib/cart-indexeddb-lock';

export type CartItemOption = {
  id: string;
  groupId: string;
  groupName: string;
  name: string;
  price: number;
};

export type CartItem = {
  cartItemId: string;
  productId: string;
  name: string;
  price: number;
  discountPrice?: number | null;
  promoType?: 'MULTI_BUY' | null;
  promoBuyQuantity?: number | null;
  promoPayQuantity?: number | null;
  image?: string | null;
  quantity: number;
  specialInstructions: string;
  selectedOptions?: CartItemOption[];
  sellBy?: string;
  weightG?: number | null;
  unitPrice?: number | null;
  maxStock?: number | null;
};

export type CartSnapshot = {
  restaurantId: string | null;
  serviceFee: number;
  deliveryFee: number;
  items: CartItem[];
};

export type CartOwnerSwitchResult =
  | { status: 'unchanged'; owner: string }
  | { status: 'switched'; previousOwner: string; owner: string; kept: 'current' | 'target' }
  | { status: 'conflict'; previousOwner: string; owner: string; current: CartSnapshot; target: CartSnapshot };

export type ProductPriceUpdate = {
  productId: string;
  price: number;
  discountPrice?: number | null;
  maxStock?: number | null;
};


export const CART_V3_KEY = 'sadel-cart-storage-v3';
const LOCK_NAME = 'sadel-cart-storage-v3';
// A missing migration map denotes an older v3 record with unknown history.
// Never import into it: an absent owner may already have been moved or cleared.
type Registry = { version: 3; owners: Record<string, CartSnapshot>; migration?: Record<string, true> };
export type CartMigrationResult = { status: 'imported' | 'absent' | 'already-handled' | 'unsafe-history' } | { status: 'error'; message: string };
export type CartMigrationInspection = { status: 'ready'; owners: string[]; unsafe: boolean } | { status: 'error'; message: string };
type CartState = CartSnapshot & {
  ownerKey: string;
  error: string | null;
  addItem: (item: CartItem, restaurantId: string, serviceFee?: number, deliveryFee?: number) => Promise<boolean>;
  updateItem: (cartItemId: string, patch: Partial<Pick<CartItem, 'quantity' | 'specialInstructions'>>) => Promise<boolean>;
  adjustItemQuantity: (cartItemId: string, delta: number) => Promise<boolean>;
  decreaseQuantity: (productId: string) => Promise<boolean>;
  clearCart: () => Promise<boolean>;
  clearCartIfExpected: (ownerKey: string, itemsSnapshot: CartItem[]) => Promise<boolean>;
  setCart: (items: CartItem[], restaurantId: string, deliveryFee?: number) => Promise<boolean>;
  refreshItemImages: (updates: Array<{ cartItemId: string; image: string }>) => Promise<boolean>;
  refreshItemPrices: (updates: ProductPriceUpdate[]) => Promise<boolean>;
  switchOwner: (nextOwner: string, choice?: 'current' | 'target', expected?: { current: CartSnapshot; target: CartSnapshot }) => Promise<CartOwnerSwitchResult | { status: 'error'; message: string }>;
  migrateLegacyOwner: (owner: string) => Promise<CartMigrationResult>;
  inspectLegacyOwners: (owners: string[]) => Promise<CartMigrationInspection>;
  skipLegacyOwners: (owners: string[]) => Promise<CartMigrationResult>;
};

const empty = (): CartSnapshot => ({ restaurantId: null, serviceFee: 0, deliveryFee: 0, items: [] });
const snapshot = (state: CartSnapshot): CartSnapshot => ({ restaurantId: state.restaurantId, serviceFee: state.serviceFee, deliveryFee: state.deliveryFee, items: state.items });
const equal = (a: CartSnapshot, b: CartSnapshot) => JSON.stringify(snapshot(a)) === JSON.stringify(snapshot(b));
class CartIdentityChanged extends Error {
  constructor() { super('La sesión cambió; no se modificó el carrito.'); }
}
function identity(): string | null {
  try {
    const store = storage();
    return store ? JSON.stringify([store.getItem('sadel.customer.token'), store.getItem('sadel.customer.user')]) : null;
  } catch { return null; }
}
function decode(raw: string | null): Registry {
  if (raw === null) return { version: 3, owners: {}, migration: {} };
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || (value as Registry).version !== 3 || !(value as Registry).owners || typeof (value as Registry).owners !== 'object' || Array.isArray((value as Registry).owners)) throw new Error('Registro inválido');
  const registry = value as Registry;
  if (registry.migration !== undefined && (!registry.migration || typeof registry.migration !== 'object' || Array.isArray(registry.migration) || Object.values(registry.migration).some(value => value !== true))) throw new Error('Registro de migración inválido');
  for (const cart of Object.values(registry.owners)) {
    if (!cart || !Array.isArray(cart.items) || !(cart.restaurantId === null || typeof cart.restaurantId === 'string') || typeof cart.serviceFee !== 'number' || typeof cart.deliveryFee !== 'number') throw new Error('Carrito inválido');
  }
  return registry;
}
function markOwner(registry: Registry, owner: string): void {
  if (registry.migration) Object.defineProperty(registry.migration, owner, { value: true, enumerable: true, configurable: true, writable: true });
}
function decodeLegacy(raw: string): CartSnapshot {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || (parsed as { version?: unknown }).version !== 2) throw new Error('Carrito v2 inválido.');
  const state = (parsed as { state?: Partial<CartSnapshot> }).state;
  if (!state || !Array.isArray(state.items) || !(state.restaurantId === null || typeof state.restaurantId === 'string') || typeof state.serviceFee !== 'number' || typeof state.deliveryFee !== 'number') throw new Error('Carrito v2 inválido.');
  return { items: state.items, restaurantId: state.restaurantId, serviceFee: state.serviceFee, deliveryFee: state.deliveryFee };
}
function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
function locks(): { request<T>(name: string, callback: () => T): Promise<T> } | null {
  try {
    if (typeof navigator === 'undefined') return null;
    if (navigator.locks) return navigator.locks;
    return typeof indexedDB === 'undefined' ? null : createCartIndexedDbLock(indexedDB);
  } catch { return null; }
}
function ownerCart(registry: Registry, owner: string): CartSnapshot {
  return Object.prototype.hasOwnProperty.call(registry.owners, owner) ? registry.owners[owner] : empty();
}
function initial(): { owner: string; cart: CartSnapshot; error: string | null } {
  try {
    const store = storage();
    if (!store || !locks()) throw new Error('El almacenamiento seguro del carrito no está disponible.');
    const registry = decode(store.getItem(CART_V3_KEY));
    const rawUser = store.getItem('sadel.customer.user');
    const user = rawUser ? JSON.parse(rawUser) as { id?: unknown } : null;
    const owner = ownerCart(registry, GUEST_CART_OWNER).items.length || !store.getItem('sadel.customer.token')
      ? GUEST_CART_OWNER : cartOwnerForUser(typeof user?.id === 'string' ? user.id : null);
    return { owner, cart: ownerCart(registry, owner), error: null };
  } catch (error) { return { owner: GUEST_CART_OWNER, cart: empty(), error: error instanceof Error ? error.message : 'No se pudo leer el carrito.' }; }
}
const initialState = initial();
let visibleIdentity = identity();

export const useCartStore = create<CartState>()((set, get) => {
  async function run<R>(expectedIdentity: string | null, update: (registry: Registry) => { write: boolean; result: R }): Promise<R> {
    if (expectedIdentity === null) throw new Error('El almacenamiento seguro del carrito no está disponible.');
    const result = await transactCart({ locks: locks(), storage: storage(), lockName: LOCK_NAME, key: CART_V3_KEY, decode,
      encode: JSON.stringify,
      update: (registry) => {
        if (identity() !== expectedIdentity) throw new CartIdentityChanged();
        const decision = update(registry);
        return decision.write ? { write: true, value: registry, result: decision.result } : { write: false, result: decision.result };
      },
    });
    if (identity() !== expectedIdentity) throw new CartIdentityChanged();
    return result;
  }
  function fail(error: unknown): string {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar el carrito.';
    set(error instanceof CartIdentityChanged ? { ...empty(), error: message } : { error: message });
    return message;
  }
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(work: (expectedIdentity: string | null) => Promise<T>): Promise<T> {
    const expectedIdentity = identity();
    const next = queue.then(() => work(expectedIdentity), () => work(expectedIdentity));
    queue = next;
    return next;
  }
  function mutate(update: (cart: CartSnapshot) => CartSnapshot, expected?: CartSnapshot): Promise<boolean> {
    const owner = get().ownerKey;
    return serial(async expectedIdentity => {
    try {
      const result = await run(expectedIdentity, (registry) => {
        if (visibleIdentity !== expectedIdentity) throw new CartIdentityChanged();
        if (get().ownerKey !== owner) throw new Error('El dueño del carrito cambió; no se modificó el carrito.');
        const current = ownerCart(registry, owner);
        if (expected && !equal(current, expected)) return { write: false, result: { cart: current, conflict: true } };
        const cart = update(current);
        Object.defineProperty(registry.owners, owner, { value: cart, enumerable: true, configurable: true, writable: true });
        markOwner(registry, owner);
        return { write: true, result: { cart, conflict: false } };
      });
      if (get().ownerKey === owner) set({ ...result.cart, error: result.conflict ? 'El carrito cambió en otra pestaña; vuelve a intentarlo.' : null });
      return !result.conflict;
    } catch (error) { fail(error); return false; }
    });
  }
  function clearExpected(owner: string, items: CartItem[], expectedCart?: CartSnapshot): Promise<boolean> {
    // Freeze the caller's expectation before waiting in either queue.
    const expectedItems = JSON.stringify(items);
    const expected = expectedCart ? JSON.stringify(expectedCart) : undefined;
    return serial(async expectedIdentity => {
      try {
        const result = await run(expectedIdentity, registry => {
          if (visibleIdentity !== expectedIdentity) throw new CartIdentityChanged();
          const cart = ownerCart(registry, owner);
          if (get().ownerKey !== owner || JSON.stringify(cart.items) !== expectedItems ||
              (expected !== undefined && JSON.stringify(snapshot(cart)) !== expected)) {
            return { write: false, result: false };
          }
          Object.defineProperty(registry.owners, owner, { value: empty(), enumerable: true, configurable: true, writable: true });
          markOwner(registry, owner);
          return { write: true, result: true };
        });
        if (result && get().ownerKey === owner) set({ ...empty(), error: null });
        if (!result) set({ error: 'El carrito o su dueño cambió; no se vació el carrito.' });
        return result;
      } catch (error) { fail(error); return false; }
    });
  }
  return {
    ownerKey: initialState.owner, ...initialState.cart, error: initialState.error,
    inspectLegacyOwners: owners => serial(async expectedIdentity => {
      try {
        const result = await run<{ owners: string[]; unsafe: boolean }>(expectedIdentity, registry => {
          const store = storage();
          if (!store) throw new Error('El almacenamiento seguro del carrito no está disponible.');
          const candidates: string[] = [];
          let unsafe = false;
          for (const owner of new Set(owners)) {
            if (registry.migration && (Object.prototype.hasOwnProperty.call(registry.migration, owner) || Object.prototype.hasOwnProperty.call(registry.owners, owner))) continue;
            const raw = store.getItem(cartStorageKey(owner));
            if (raw === null) continue;
            if (!registry.migration) { unsafe = true; continue; }
            decodeLegacy(raw);
            candidates.push(owner);
          }
          return { write: false, result: { owners: candidates, unsafe } };
        });
        return { status: 'ready', ...result };
      } catch (error) { return { status: 'error', message: fail(error) }; }
    }),
    skipLegacyOwners: owners => serial(async expectedIdentity => {
      try {
        return await run<CartMigrationResult>(expectedIdentity, registry => {
          if (!registry.migration) return { write: false, result: { status: 'unsafe-history' } };
          for (const owner of owners) markOwner(registry, owner);
          return { write: true, result: { status: 'already-handled' } };
        });
      } catch (error) { return { status: 'error', message: fail(error) }; }
    }),
    // Explicit opt-in only. The v2 writer cannot participate in this lock:
    // its data is retained and subsequent v2 edits are never auto-reimported.
    migrateLegacyOwner: owner => serial(async expectedIdentity => {
      try {
        const result = await run<{ status: 'imported' | 'absent' | 'already-handled' | 'unsafe-history'; cart?: CartSnapshot }>(expectedIdentity, registry => {
          if (!registry.migration) return { write: false, result: { status: 'unsafe-history' } };
          if (Object.prototype.hasOwnProperty.call(registry.migration, owner) || Object.prototype.hasOwnProperty.call(registry.owners, owner)) return { write: false, result: { status: 'already-handled' } };
          const store = storage();
          if (!store) throw new Error('El almacenamiento seguro del carrito no está disponible.');
          const raw = store.getItem(cartStorageKey(owner));
          const cart = raw === null ? undefined : decodeLegacy(raw);
          if (cart) Object.defineProperty(registry.owners, owner, { value: cart, enumerable: true, configurable: true, writable: true });
          markOwner(registry, owner);
          return { write: true, result: { status: cart ? 'imported' : 'absent', cart } };
        });
        if (result.cart && get().ownerKey === owner) set({ ...result.cart, error: null });
        else set({ error: null });
        return { status: result.status };
      } catch (error) { return { status: 'error', message: fail(error) }; }
    }),
    addItem: (item, restaurantId, serviceFee = 0, deliveryFee = 0) => mutate((cart) => {
      if (item.quantity <= 0) return cart;
      const items = cart.restaurantId && cart.restaurantId !== restaurantId ? [] : cart.items;
      const index = items.findIndex((i) => i.productId === item.productId &&
        (i.selectedOptions || []).map(o => o.id).sort().join(',') === (item.selectedOptions || []).map(o => o.id).sort().join(',') &&
        (i.weightG || null) === (item.weightG || null) && (i.specialInstructions || '').trim() === (item.specialInstructions || '').trim());
      const next = [...items];
      if (index < 0) next.push({ ...item });
      else next[index] = { ...next[index], quantity: next[index].quantity + item.quantity };
      return { restaurantId, serviceFee, deliveryFee, items: next };
    }),
    updateItem: (id, patch) => mutate(cart => ({ ...cart, items: cart.items.map(item => item.cartItemId === id ? { ...item, ...patch } : item).filter(item => item.quantity > 0) })),
    adjustItemQuantity: (id, delta) => mutate(cart => ({
      ...cart,
      items: cart.items.map(item => item.cartItemId === id ? { ...item, quantity: item.quantity + delta } : item).filter(item => item.quantity > 0),
    })),
    decreaseQuantity: (productId) => mutate(cart => {
      const last = cart.items.filter(item => item.productId === productId).slice(-1)[0];
      return { ...cart, items: cart.items.map(item => last && item.cartItemId === last.cartItemId ? { ...item, quantity: item.quantity - 1 } : item).filter(item => item.quantity > 0) };
    }),
    clearCart: () => {
      const state = get();
      return clearExpected(state.ownerKey, state.items, snapshot(state));
    },
    clearCartIfExpected: (owner, items) => clearExpected(owner, items),
    setCart: (items, restaurantId, deliveryFee = 0) => mutate(cart => ({ ...cart, items, restaurantId, deliveryFee }), snapshot(get())),
    refreshItemImages: updates => mutate(cart => {
      const images = new Map(updates.map(update => [update.cartItemId, update.image]));
      return { ...cart, items: cart.items.map(item => images.has(item.cartItemId) ? { ...item, image: images.get(item.cartItemId)! } : item) };
    }),
    refreshItemPrices: updates => mutate(cart => {
      const prices = new Map(updates.map(update => [update.productId, update]));
      return { ...cart, items: cart.items.map(item => {
        const fresh = prices.get(item.productId);
        return fresh ? { ...item, price: fresh.price, discountPrice: fresh.discountPrice != null ? fresh.discountPrice : item.discountPrice, maxStock: null } : item;
      }) };
    }),
    switchOwner: (nextOwner, choice, expected) => {
      const previousOwner = get().ownerKey;
      return serial(async expectedIdentity => {
      try {
        const result = await run<CartOwnerSwitchResult & { cart?: CartSnapshot }>(expectedIdentity, (registry) => {
          if (get().ownerKey !== previousOwner) throw new Error('El dueño del carrito cambió; vuelve a intentarlo.');
          const current = ownerCart(registry, previousOwner);
          if (previousOwner === nextOwner) return { write: false, result: { status: 'unchanged', owner: nextOwner, cart: current } };
          const target = ownerCart(registry, nextOwner);
          const plan = planCartOwnerSwitch({ currentOwner: previousOwner, nextOwner, currentItems: current.items.length, targetItems: target.items.length });
          if (plan.action === 'conflict' && (!choice || !expected || !equal(expected.current, current) || !equal(expected.target, target)))
            return { write: false, result: { status: 'conflict', previousOwner, owner: nextOwner, current, target } };
          const kept = choice ?? (plan.action === 'switch' ? plan.take : 'target');
          const cart = kept === 'current' ? current : target;
          Object.defineProperty(registry.owners, nextOwner, { value: cart, enumerable: true, configurable: true, writable: true });
          markOwner(registry, previousOwner);
          markOwner(registry, nextOwner);
          if (previousOwner === GUEST_CART_OWNER) delete registry.owners[previousOwner];
          return { write: true, result: { status: 'switched', previousOwner, owner: nextOwner, kept, cart } };
        });
        visibleIdentity = expectedIdentity;
        if (get().ownerKey === previousOwner) {
          if (result.status === 'switched' || result.status === 'unchanged') set({ ownerKey: nextOwner, ...result.cart!, error: null });
          else set({ ...result.current, error: null });
        }
        return result;
      } catch (error) { return { status: 'error' as const, message: fail(error) }; }
      });
    },
  };
});

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key !== CART_V3_KEY && event.key !== null) return;
    try {
      const store = storage();
      if (!store || !locks()) throw new Error('El almacenamiento seguro del carrito no está disponible.');
      if (identity() !== visibleIdentity) throw new CartIdentityChanged();
      const registry = decode(store.getItem(CART_V3_KEY));
      useCartStore.setState({ ...ownerCart(registry, useCartStore.getState().ownerKey), error: null });
    } catch (error) { useCartStore.setState({ ...(error instanceof CartIdentityChanged ? empty() : {}), error: error instanceof Error ? error.message : 'No se pudo leer el carrito.' }); }
  });
}
