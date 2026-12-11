/**
 * Propiedad del carrito persistido.
 *
 * El visitante y cada cuenta tienen un espacio separado. El carrito legado
 * (`sadel-cart-storage`) queda intacto y no se expone: su dueño es ambiguo.
 */
export const CART_STORAGE_BASE = 'sadel-cart-storage-v2';
export const LEGACY_CART_STORAGE_KEY = 'sadel-cart-storage';
export const GUEST_CART_OWNER = 'guest';

export type CartOwnerSwitchPlan =
  | { action: 'unchanged' }
  | { action: 'switch'; take: 'current' | 'target' }
  | { action: 'conflict' };

export function cartOwnerForUser(userId: string | null | undefined): string {
  return userId ? `user:${encodeURIComponent(userId)}` : GUEST_CART_OWNER;
}

export function isGuestCartOwner(owner: string): boolean {
  return owner === GUEST_CART_OWNER;
}

export function cartStorageKey(owner: string, base: string = CART_STORAGE_BASE): string {
  return `${base}.${owner}`;
}

/**
 * Decide qué carrito mostrar al cambiar de identidad.
 *
 * - Visitante → cuenta: si ambos tienen productos hay conflicto y decide el
 *   usuario. Si la cuenta está vacía, el carrito del visitante se traslada.
 * - Cuenta → visitante u otra cuenta: nunca se pregunta; cada dueño conserva
 *   el suyo y el carrito de la cuenta no queda visible para el siguiente
 *   visitante del dispositivo.
 */
export function planCartOwnerSwitch(params: {
  currentOwner: string;
  nextOwner: string;
  currentItems: number;
  targetItems: number;
}): CartOwnerSwitchPlan {
  if (params.currentOwner === params.nextOwner) return { action: 'unchanged' };

  const signIn = isGuestCartOwner(params.currentOwner) && !isGuestCartOwner(params.nextOwner);
  if (!signIn) return { action: 'switch', take: 'target' };

  if (params.currentItems > 0 && params.targetItems > 0) return { action: 'conflict' };
  if (params.targetItems > 0) return { action: 'switch', take: 'target' };
  return { action: 'switch', take: 'current' };
}
