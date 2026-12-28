/**
 * Origen canónico de la app del comensal (la única que sirve las rutas públicas
 * como /reparto/ver/[token] y /restaurantes/[id]).
 *
 * Regla de precedencia (sin necesidad de recompilar el frontend si cambia el dominio):
 *   1. CUSTOMER_WEB_URL  -> variable canónica de la app del comensal
 *   2. WEBAPP_URL        -> alias existente usado por los jobs/notificaciones
 * Sin fallback de producción. Solo se admite el origen local explícito.
 */
import { getWingslabCustomerUrl } from '@sadel/shared';

export const DEFAULT_CUSTOMER_WEB_URL = '';

export function getCustomerWebUrl(): string {
  const configured = (process.env.CUSTOMER_WEB_URL || process.env.WEBAPP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  return getWingslabCustomerUrl();
}

/**
 * Origen de la PWA de reparto. Debe ser distinto del origen del comensal para
 * que Android no abra la PWA del comensal al tocar un enlace `/reparto/...`.
 * Si no se configuró un origen propio, conserva el comportamiento histórico.
 */
export function getDriverAppUrl(): string {
  const configured = (process.env.DRIVER_APP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  return getCustomerWebUrl();
}

/** URL pública de entrega que codifica el QR de reparto (token de un solo uso). */
export function buildCustomerDeliveryUrl(token: string): string {
  const base = getDriverAppUrl();
  return `${base}/reparto/ver/${encodeURIComponent(token)}`;
}
