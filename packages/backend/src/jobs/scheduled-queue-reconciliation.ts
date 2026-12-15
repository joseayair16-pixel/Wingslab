import type { PrismaClient } from '@prisma/client';
import { SCHEDULED_RELEASED } from '../services/scheduled-release-marker';
import type { ScheduledEffectHandlers } from '../services/scheduled-effect-outbox';

/**
 * PostgreSQL, not the delivered outbox or Redis, decides which scheduled
 * orders belong in the queue. Separate cursors prevent historical terminal
 * orders from starving pending ones. Each pass eventually wraps, including
 * orders inserted or changed behind the cursor.
 */
export function createScheduledQueueReconciler(
  db: PrismaClient,
  queue: ScheduledEffectHandlers['QUEUE'],
  onError: (error: unknown, orderId: string) => void,
  batchSize = 100,
): () => Promise<void> {
  const cursors: Array<string | undefined> = [undefined, undefined];
  const take = Number.isFinite(batchSize) ? Math.max(1, Math.min(500, Math.floor(batchSize))) : 100;
  return async () => {
    for (let i = 0; i < cursors.length; i++) {
      const orders = await db.order.findMany({
        where: {
          ...(cursors[i] ? { id: { gt: cursors[i] } } : {}),
          status: i === 0 ? 'PENDING' : { not: 'PENDING' },
          scheduledDeliveryAt: { not: null },
          tracking: { some: { notes: SCHEDULED_RELEASED } },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take,
      });
      for (const order of orders) {
        try {
          // The same handler rechecks state before and after enqueue. No outbox
          // statuses are modified and notification handlers are never invoked.
          await queue({ id: '', orderId: order.id, decision: 'RELEASE', channel: 'QUEUE', payload: {}, attempts: 0 });
        } catch (error) {
          onError(error, order.id);
        }
      }
      cursors[i] = orders.length === take ? orders[orders.length - 1].id : undefined;
    }
  };
}
