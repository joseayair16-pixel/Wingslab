import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { sendPushNotification } from './notification.service';
import type { NotificationPayload } from './notification-types';

export type ScheduledDecision = 'RELEASE' | 'REJECT';
export type ScheduledChannel = 'QUEUE' | 'SOCKET' | 'PUSH';
export type ScheduledEffect = {
  id: string;
  orderId: string;
  decision: ScheduledDecision;
  channel: ScheduledChannel;
  payload: Prisma.JsonValue;
  attempts: number;
};

// This narrow facade also permits hermetic stores in tests. The Prisma client
// must be regenerated after applying the schema before wiring this module.
type Delegate = {
  createMany(args: unknown): Promise<{ count: number }>;
  findMany(args: unknown): Promise<ScheduledEffect[]>;
  updateMany(args: unknown): Promise<{ count: number }>;
};
type Db = PrismaClient | Prisma.TransactionClient;
const delegate = (db: Db): Delegate =>
  (db as unknown as { scheduledEffectOutbox: Delegate }).scheduledEffectOutbox;

/**
 * Call inside the SAME database transaction as the decision/marker. Repeating
 * this call never overwrites the original snapshot or resets completed work.
 * Each decision/channel pair must have one unambiguous meaning per order.
 */
export async function recordScheduledEffects(
  tx: Db,
  orderId: string,
  decision: ScheduledDecision,
  effects: Array<{ channel: ScheduledChannel; payload: Prisma.InputJsonValue }>,
): Promise<number> {
  if (!effects.length) return 0;
  const result = await delegate(tx).createMany({
    data: effects.map(effect => ({ id: randomUUID(), orderId, decision, ...effect })),
    skipDuplicates: true,
  });
  return result.count;
}

export type ScheduledEffectHandlers = Record<ScheduledChannel, (effect: ScheduledEffect) => Promise<void>>;

/**
 * Attempts are at-least-once, not exactly-once: a worker can crash after an
 * external effect and before recording success, or continue after lease expiry.
 * Handlers must use orderId+decision+channel as a stable deduplication key;
 * socket emission is not an acknowledgement of client receipt.
 */
export async function dispatchScheduledEffects(
  db: Db,
  handlers: ScheduledEffectHandlers,
  onError: (error: unknown, effect: ScheduledEffect) => void,
  options: { now?: () => Date; limit?: number; leaseMs?: number } = {},
): Promise<number> {
  const store = delegate(db);
  const clock = options.now ?? (() => new Date());
  const now = clock();
  const due = {
    OR: [
      { status: 'PENDING', nextAttemptAt: { lte: now } },
      { status: 'PROCESSING', leaseUntil: { lte: now } },
    ],
  };
  const candidates = await store.findMany({
    where: due, orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: Math.min(50, Math.max(1, Math.floor(options.limit ?? 50))),
  });
  let delivered = 0;
  for (const effect of candidates) {
    const leaseUntil = new Date(clock().getTime() + (options.leaseMs ?? 30_000));
    const claimed = await store.updateMany({
      where: { id: effect.id, attempts: effect.attempts, ...due },
      data: { status: 'PROCESSING', leaseUntil, attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;
    const attempts = effect.attempts + 1;
    const ownership = { id: effect.id, status: 'PROCESSING', attempts, leaseUntil };
    try {
      await handlers[effect.channel]({ ...effect, attempts });
      const result = await store.updateMany({
        where: ownership,
        data: { status: 'DELIVERED', deliveredAt: clock(), leaseUntil: null, lastError: null },
      });
      delivered += result.count;
    } catch (error) {
      onError(error, effect);
      const backoff = Math.min(5_000 * 2 ** Math.min(attempts - 1, 6), 300_000);
      try {
        await store.updateMany({
          where: ownership,
          data: {
            status: 'PENDING', leaseUntil: null,
            nextAttemptAt: new Date(clock().getTime() + backoff),
            lastError: 'No se pudo entregar el efecto programado.',
          },
        });
      } catch (retryError) {
        onError(retryError, effect);
      }
    }
  }
  return delivered;
}

/**
 * Push owns its retries here, not in notification-retry. Disabled providers
 * remain pending; no subscriptions is a completed no-op. Partial success is
 * retried and can duplicate notifications on already successful devices.
 */
export async function sendScheduledEffectPush(userId: string, payload: NotificationPayload): Promise<void> {
  const result = await sendPushNotification(userId, payload, { skipRetryQueue: true });
  if ('reason' in result && result.reason === 'NO_SUBSCRIPTIONS') return;
  if (!result.totalAttempted || result.totalSent < result.totalAttempted) {
    throw new Error('Push no disponible o entrega parcial.');
  }
}
