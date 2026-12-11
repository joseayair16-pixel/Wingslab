import { GUEST_CART_OWNER, cartOwnerForUser, cartStorageKey, planCartOwnerSwitch } from './cart-owner';

const userOwner = cartOwnerForUser('user-1');

describe('propiedad del carrito', () => {
  it('separa visitante y cada cuenta', () => {
    expect(cartOwnerForUser(null)).toBe(GUEST_CART_OWNER);
    expect(cartOwnerForUser('abc')).toBe('user:abc');
    expect(cartOwnerForUser('user:with/slash')).toBe(`user:${encodeURIComponent('user:with/slash')}`);
    expect(cartStorageKey(userOwner)).toBe(`sadel-cart-storage-v2.${userOwner}`);
    expect(cartStorageKey(GUEST_CART_OWNER)).toBe('sadel-cart-storage-v2.guest');
  });

  it('no cambia nada si el dueño es el mismo', () => {
    expect(planCartOwnerSwitch({ currentOwner: GUEST_CART_OWNER, nextOwner: GUEST_CART_OWNER, currentItems: 2, targetItems: 3 }))
      .toEqual({ action: 'unchanged' });
  });

  it('pregunta solo al iniciar sesión con productos en ambos carritos', () => {
    expect(planCartOwnerSwitch({ currentOwner: GUEST_CART_OWNER, nextOwner: userOwner, currentItems: 1, targetItems: 1 }))
      .toEqual({ action: 'conflict' });
  });

  it('traslada el carrito del visitante si la cuenta no tiene productos', () => {
    expect(planCartOwnerSwitch({ currentOwner: GUEST_CART_OWNER, nextOwner: userOwner, currentItems: 2, targetItems: 0 }))
      .toEqual({ action: 'switch', take: 'current' });
    expect(planCartOwnerSwitch({ currentOwner: GUEST_CART_OWNER, nextOwner: userOwner, currentItems: 0, targetItems: 2 }))
      .toEqual({ action: 'switch', take: 'target' });
  });

  it('al cerrar sesión o cambiar de cuenta nunca expone el carrito de la cuenta', () => {
    expect(planCartOwnerSwitch({ currentOwner: userOwner, nextOwner: GUEST_CART_OWNER, currentItems: 5, targetItems: 5 }))
      .toEqual({ action: 'switch', take: 'target' });
    expect(planCartOwnerSwitch({ currentOwner: cartOwnerForUser('a'), nextOwner: cartOwnerForUser('b'), currentItems: 5, targetItems: 5 }))
      .toEqual({ action: 'switch', take: 'target' });
  });
});
