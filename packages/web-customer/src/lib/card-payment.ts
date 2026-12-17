export type CardPaymentConfig = {
  cardPaymentsEnabled: boolean;
  publicKey: string | null;
};

const publicKeyPattern = /^(TEST-|APP_USR-)/;

export function parseCardPaymentConfig(payload: unknown): CardPaymentConfig {
  const root = payload && typeof payload === 'object' ? payload as { success?: unknown; data?: unknown } : null;
  const data = root?.data && typeof root.data === 'object' ? root.data as Record<string, unknown> : null;
  const publicKey = typeof data?.publicKey === 'string' && publicKeyPattern.test(data.publicKey)
    ? data.publicKey
    : null;
  const cardPaymentsEnabled = root?.success === true && data?.cardPaymentsEnabled === true && Boolean(publicKey);
  return { cardPaymentsEnabled, publicKey: cardPaymentsEnabled ? publicKey : null };
}

export async function fetchCardPaymentConfig(apiBase: string, signal?: AbortSignal): Promise<CardPaymentConfig> {
  try {
    const response = await fetch(`${apiBase}/checkout/config`, { cache: 'no-store', signal });
    if (!response.ok) return { cardPaymentsEnabled: false, publicKey: null };
    return parseCardPaymentConfig(await response.json());
  } catch {
    return { cardPaymentsEnabled: false, publicKey: null };
  }
}

/** Card checkout requires the backend-enabled test card payment config and restaurant opt-in. */
export function isCardPaymentEnabled(cardPaymentsEnabled: boolean, restaurantAcceptsCard: boolean): boolean {
  return cardPaymentsEnabled === true && restaurantAcceptsCard === true;
}
