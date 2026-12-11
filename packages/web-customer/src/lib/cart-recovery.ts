import { GUEST_CART_OWNER, cartOwnerForUser } from './cart-owner';
import type { CartMigrationInspection, CartMigrationResult, CartOwnerSwitchResult } from '../store/cartStore';

type SwitchResult = CartOwnerSwitchResult | { status: 'error'; message: string };
export type RecoverySession = { token: string; userId: string | null };
type RecoveryStore = {
  inspectLegacyOwners: (owners: string[]) => Promise<CartMigrationInspection>;
  migrateLegacyOwner: (owner: string) => Promise<CartMigrationResult>;
  skipLegacyOwners: (owners: string[]) => Promise<CartMigrationResult>;
  switchOwner: (owner: string) => Promise<SwitchResult>;
  ownerKey: () => string;
};
export function recoveryOwners(session: RecoverySession): string[] {
  if (session.token && !session.userId) throw new Error('No se pudo verificar la identidad para recuperar el carrito.');
  const account = cartOwnerForUser(session.token ? session.userId : null);
  return account === GUEST_CART_OWNER ? [GUEST_CART_OWNER] : [GUEST_CART_OWNER, account];
}
export async function inspectCartRecovery(store: RecoveryStore, session: RecoverySession, current: () => boolean): Promise<CartMigrationInspection | { status: 'cancelled' }> {
  if (!current()) return { status: 'cancelled' };
  const result = await store.inspectLegacyOwners(recoveryOwners(session));
  return current() ? result : { status: 'cancelled' };
}
export async function finishCartRecovery(store: RecoveryStore, session: RecoverySession, owners: string[], recover: boolean, current: () => boolean): Promise<SwitchResult | { status: 'cancelled' }> {
  const allowed = recoveryOwners(session);
  if (owners.some(owner => !allowed.includes(owner))) return { status: 'error', message: 'No se puede recuperar un carrito de otra cuenta.' };
  if (!current()) return { status: 'cancelled' };
  if (!recover && owners.length) {
    const result = await store.skipLegacyOwners(owners);
    if (!current()) return { status: 'cancelled' };
    if (result.status === 'error') return result;
    if (result.status === 'unsafe-history') return { status: 'error', message: 'No se pudo guardar la decisión sobre el carrito anterior.' };
  }
  if (recover) {
    for (const owner of owners) {
      if (!current()) return { status: 'cancelled' };
      const result = await store.migrateLegacyOwner(owner);
      if (!current()) return { status: 'cancelled' };
      if (result.status === 'error') return result;
      if (result.status === 'unsafe-history') return { status: 'error', message: 'No es seguro recuperar automáticamente este carrito anterior.' };
    }
  }
  // An earlier attempt may have imported guest and then failed before importing
  // the account. Always resolve any pending guest cart, including on retry.
  if (session.token && store.ownerKey() !== GUEST_CART_OWNER) {
    if (!current()) return { status: 'cancelled' };
    const guest = await store.switchOwner(GUEST_CART_OWNER);
    if (!current()) return { status: 'cancelled' };
    if (guest.status === 'error' || guest.status === 'conflict') return guest;
  }
  if (!current()) return { status: 'cancelled' };
  const result = await store.switchOwner(cartOwnerForUser(session.token ? session.userId : null));
  return current() ? result : { status: 'cancelled' };
}
