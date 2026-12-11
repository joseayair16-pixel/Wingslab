/** Authenticate the seller with Mercado Pago; never trust the token prefix alone. */
export async function verifyMercadoPagoTestAccount(token: string): Promise<boolean> {
  try {
    const response = await fetch('https://api.mercadopago.com/users/me', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || !('tags' in payload)) return false;
    const tags = (payload as { tags?: unknown }).tags;
    return Array.isArray(tags) && tags.includes('test_user');
  } catch {
    return false;
  }
}
