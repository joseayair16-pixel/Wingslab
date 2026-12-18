export type MenuPromotion = {
  id: string;
  kind: 'modal' | 'banner';
  audience: 'all' | 'visitors' | 'customers';
  title: string;
  text: string;
  imageId: string;
  targetUrl: string;
  buttonLabel: string;
  frequency: 'session' | 'daily' | 'once';
  startsAt: string | null;
  endsAt: string | null;
};

export const MENU_PROMOTIONS_PATH = '/public/menu-content';
export const menuPromotionImage = (apiBase: string, imageId: string) => `${apiBase}/public/menu-images/${encodeURIComponent(imageId)}`;

function usablePromotionToken(token: string): string {
  if (!token || typeof window === 'undefined') return token;
  try {
    const storedToken = window.localStorage.getItem('sadel.customer.token');
    const rawExpires = window.localStorage.getItem('sadel.customer.tokenExpiresAt');
    const expiresAt = rawExpires === null ? null : Number(rawExpires);
    // Si el estado de la vista quedó atrás del token vigente, usar el actual.
    if (storedToken && storedToken !== token) {
      if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() + 120_000 >= expiresAt) return '';
      return storedToken;
    }
    if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() + 120_000 >= expiresAt) return '';
  } catch {
    /* localStorage no disponible: conservar el token recibido */
  }
  return token;
}

/** Un token vencido no debe impedir ver las promociones públicas. */
export async function fetchMenuPromotions(apiBase: string, token: string, signal: AbortSignal): Promise<Response> {
  const url = `${apiBase}${MENU_PROMOTIONS_PATH}`;
  const authToken = usablePromotionToken(token);
  const response = await fetch(url, {
    signal, cache: 'no-store', headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
  });
  if (response.status === 401 && authToken && !signal.aborted) {
    return fetch(url, { signal, cache: 'no-store' });
  }
  return response;
}

export function readMenuPromotions(payload: unknown): MenuPromotion[] | null {
  const response = payload as { success?: boolean; data?: unknown } | null;
  if (response?.success !== true || !Array.isArray(response.data)) return null;
  return response.data.filter((entry: unknown): entry is MenuPromotion => {
    const item = entry as Partial<MenuPromotion> | null;
    return !!item && typeof item.id === 'string' && typeof item.title === 'string' &&
      (item.kind === 'banner' || item.kind === 'modal') &&
      (item.audience === 'all' || item.audience === 'visitors' || item.audience === 'customers') &&
      (item.frequency === 'once' || item.frequency === 'daily' || item.frequency === 'session') &&
      typeof item.text === 'string' && typeof item.targetUrl === 'string' && typeof item.buttonLabel === 'string' &&
      (item.startsAt === null || typeof item.startsAt === 'string') &&
      (item.endsAt === null || typeof item.endsAt === 'string') &&
      typeof item.imageId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(item.imageId);
  });
}
