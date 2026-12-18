import { prisma } from '../config/database';
import { logger } from '../utils/logger';
import type { NotificationPayload } from './notification-types';
import { notificationRetryDedupeKey } from './notification-retry-key';

const MINUTE = 60 * 1000;
// TTL corto por evento: evita que avisos viejos lleguen horas después al
// despertar el dispositivo. Los estados efímeros caducan rápido; los que
// requieren acción del usuario conservan una ventana razonable.
const TTL_BY_EVENT: Record<string, number> = {
  'order:created': 5 * MINUTE,
  'order:accepted': 15 * MINUTE,
  'order:preparing': 15 * MINUTE,
  'order:eta-updated': 15 * MINUTE,
  'order:rescheduled': 15 * MINUTE,
  'order:in-transit': 30 * MINUTE,
  'order:driver-arrived': 30 * MINUTE,
  'order:driver_arrived': 30 * MINUTE,
  'order:arrival-reminder': 15 * MINUTE,
  'order:delivered': 30 * MINUTE,
  'order:completed': 30 * MINUTE,
  'order:cancelled': 30 * MINUTE,
  'order:rejected': 30 * MINUTE,
  'order:cancellation-approved': 30 * MINUTE,
  'order:cancellation-rejected': 30 * MINUTE,
  'order:driver-assigned': 30 * MINUTE,
  'order:driver-unassigned': 30 * MINUTE,
  'order:pin-reset': 30 * MINUTE,
  'order:ready': 45 * MINUTE,
  'order:nearly-ready': 30 * MINUTE,
  'order:pickup-reminder': 15 * MINUTE,
  'order:scheduled-upcoming': 30 * MINUTE,
  'order:schedule-proposal': 60 * MINUTE,
  'order:schedule-accepted': 30 * MINUTE,
  'order:schedule-rejected': 30 * MINUTE,
  'order:delay': 30 * MINUTE,
  'order:no-drivers': 30 * MINUTE,
  'order:no-drivers-available': 30 * MINUTE,
  'order:support-picked-up': 30 * MINUTE,
  'order:new': 30 * MINUTE,
  'order:assigned': 30 * MINUTE,
  'new_chat_message': 10 * MINUTE,
  'delivery:assigned': 15 * MINUTE,
};

const DEFAULT_TTL_MS = 30 * MINUTE;
export const MAX_RETRY_ATTEMPTS = 12;

/** Clave de dedupe: el mismo evento del mismo pedido no se encola dos veces. */
export function computeRetryTtlMs(payload: NotificationPayload): number {
  const event = typeof payload.data?.event === 'string' ? payload.data.event : '';
  const type = typeof payload.data?.type === 'string' ? payload.data.type : '';
  return TTL_BY_EVENT[event] ?? TTL_BY_EVENT[type] ?? DEFAULT_TTL_MS;
}

/** TTL del mensaje ante el proveedor push (independiente de la cola de reintentos). */
export function computePushTtlSeconds(payload: NotificationPayload): number {
  return Math.max(60, Math.ceil(computeRetryTtlMs(payload) / 1000));
}

/**
 * Encola una notificación para reenvío en diferido. Usa upsert por clave de
 * dedupe para no acumular duplicados del mismo evento de un pedido; si ya
 * existe un intento pendiente para ese evento, no se duplica.
 */
export async function enqueueNotificationRetry(
  userId: string,
  payload: NotificationPayload,
  reason: string,
  webSubscriptionId?: string
): Promise<void> {
  try {
    const expiresAt = new Date(Date.now() + computeRetryTtlMs(payload));
    const eventKey = notificationRetryDedupeKey(userId, payload);
    const key = webSubscriptionId ? `${eventKey ?? `uid-${userId}-${Date.now()}`}:web:${webSubscriptionId}` : eventKey;
    const serialized = JSON.stringify({ ...payload, ...(webSubscriptionId ? { webSubscriptionId } : {}) });

    await prisma.notificationRetry.upsert({
      where: { dedupeKey: key ?? `uid-${userId}-${Date.now()}` },
      update: {
        userId,
        payload: serialized,
        lastError: reason,
        expiresAt,
        attempts: 0,
        maxAttempts: MAX_RETRY_ATTEMPTS,
        nextAttemptAt: new Date(),
      },
      create: {
        userId,
        dedupeKey: key,
        payload: serialized,
        lastError: reason,
        expiresAt,
        maxAttempts: MAX_RETRY_ATTEMPTS,
      },
    });
    logger.info(`[NotificationRetry] Encolado reenvío para usuario ${userId}${key ? ` (${key})` : ''}: ${reason}`);
  } catch (error: any) {
    logger.error('[NotificationRetry] Error al encolar reenvío:', error?.message);
  }
}
