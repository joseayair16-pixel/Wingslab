const legacyKey = 'sadel.customer.profile-address';
const fields = ['street', 'number', 'neighborhood', 'city', 'state', 'zipCode', 'country', 'latitude', 'longitude'] as const;

type Address = Partial<Record<(typeof fields)[number], string>>;
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function checkoutProfileKey(userId: string | null): string | null {
  return userId ? `${legacyKey}.user.${encodeURIComponent(userId)}` : null;
}

function safeAddress(value: unknown): Address {
  if (!value || typeof value !== 'object') return {};
  const result: Address = {};
  for (const field of fields) {
    const item = (value as Record<string, unknown>)[field];
    if (typeof item === 'string') result[field] = item;
  }
  return result;
}

export function clearLegacyCheckoutProfile(storage: StorageLike): void {
  try { storage.removeItem(legacyKey); } catch { /* Storage may be unavailable. */ }
}

export function readCheckoutProfile(storage: StorageLike, userId: string | null): Address {
  const key = checkoutProfileKey(userId);
  if (!key) return {};
  try {
    const raw = storage.getItem(key);
    return raw ? safeAddress(JSON.parse(raw)) : {};
  } catch { return {}; }
}

export function writeCheckoutProfile(storage: StorageLike, userId: string | null, value: unknown): void {
  const key = checkoutProfileKey(userId);
  if (!key) return;
  try { storage.setItem(key, JSON.stringify(safeAddress(value))); } catch { /* Storage may be unavailable. */ }
}
