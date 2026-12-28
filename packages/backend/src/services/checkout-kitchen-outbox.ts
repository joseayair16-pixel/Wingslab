import type { PrismaClient } from '@prisma/client';
import type { Server as SocketIOServer } from 'socket.io';
import { emitNotification } from './socket.service';
import { enqueueRestaurantOrder } from './order-workflow.service';
import { sendPushNotification } from './notification.service';
import { restaurantOrderLabel } from './restaurant-order-label';

const BATCH_SIZE = 50;
const LEASE_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;

/** Durable retry for enqueueing an already-committed paid order into the restaurant queue. */
export async function dispatchCheckoutKitchenOutbox(
  db: PrismaClient,
  io: SocketIOServer | undefined,
  onError: (error: unknown, orderId: string) => void,
  now = new Date(),
  limit = BATCH_SIZE,
) {
  const due = await db.kitchenOrderOutbox.findMany({
    where: {
      OR: [
        { status: 'PENDING', nextAttemptAt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
        { status: 'PROCESSING', leaseUntil: { lte: now } },
      ],
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    take: Math.min(Math.max(limit, 1), BATCH_SIZE),
    select: { orderId: true, attempts: true },
  });

  let delivered = 0;
  for (const { orderId, attempts: previousAttempts } of due) {
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    const claimed = await db.kitchenOrderOutbox.updateMany({
      where: {
        orderId,
        attempts: previousAttempts,
        OR: [
          { status: 'PENDING', nextAttemptAt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
          { status: 'PROCESSING', leaseUntil: { lte: now } },
        ],
      },
      data: { status: 'PROCESSING', leaseUntil, attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;

    const attempts = previousAttempts + 1;
    const ownership = { orderId, status: 'PROCESSING', attempts, leaseUntil };
    try {
      const row = await db.kitchenOrderOutbox.findUniqueOrThrow({ where: { orderId } });
      if (row.status !== 'PROCESSING' || row.attempts !== attempts ||
          row.leaseUntil?.getTime() !== leaseUntil.getTime()) continue;
      const order = await db.order.findUnique({
        where: { id: orderId },
        select: {
          id: true, restaurantId: true, orderReference: true, dailyCounter: true, paymentMethod: true, createdAt: true,
          scheduledDeliveryAt: true,
          restaurant: { select: { userId: true } },
        },
      });
      if (!order) throw new Error('El pedido confirmado no está disponible.');

      // Redis ZADD is idempotent by order ID. Throw on Redis failure so outbox retry is real.
      const scheduled = Boolean(order.scheduledDeliveryAt);
      if (!scheduled) await enqueueRestaurantOrder(row.restaurantId, orderId, row.orderCreatedAt, { throwOnError: true });
      if (io) emitNotification(io, order.restaurant.userId, 'RESTAURANT', scheduled ? 'order:scheduled' : 'order:created', {
        orderId, orderReference: order.orderReference, dailyCounter: order.dailyCounter, paymentMethod: order.paymentMethod,
        ...(scheduled ? { scheduledDeliveryAt: order.scheduledDeliveryAt } : {}),
      }, { orderId });
      // Push is independent of queue delivery: do not replay a paid order if
      // the provider fails; the notification service owns transient retries.
      void sendPushNotification(order.restaurant.userId, scheduled ? {
        title: 'Nuevo pedido programado',
        body: `${restaurantOrderLabel(order.dailyCounter)} programado para ${new Date(order.scheduledDeliveryAt!).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}.`,
        icon: '/app-icon-192.png',
        badge: '/badge.png',
        tag: `scheduled-order-${orderId}`,
        data: { orderId, orderReference: order.orderReference, event: 'order:scheduled', url: '/' },
      } : {
        title: '¡Nuevo pedido pagado!',
        body: `Pedido ${order.orderReference} — pago con tarjeta confirmado.`,
        icon: '/app-icon-192.png',
        badge: '/badge.png',
        vibrate: [500, 200, 500, 200, 500],
        requireInteraction: true,
        sound: '/sounds/notifica.wav',
        tag: `new-order-${orderId}`,
        data: { orderId, orderReference: order.orderReference, event: 'order:created', url: `/?orderId=${orderId}` },
      }, { urgency: 'high' }).catch(error => onError(error, orderId));
      const finished = await db.kitchenOrderOutbox.updateMany({
        where: ownership,
        data: { status: 'DELIVERED', deliveredAt: new Date(), leaseUntil: null, lastError: null },
      });
      if (finished.count > 0) delivered += 1;
    } catch (error) {
      onError(error, orderId);
      {
        const backoff = Math.min(5_000 * (2 ** Math.min(attempts - 1, 6)), MAX_BACKOFF_MS);
        await db.kitchenOrderOutbox.updateMany({
          where: ownership,
          data: {
            status: 'PENDING', leaseUntil: null,
            nextAttemptAt: new Date(Date.now() + backoff),
            lastError: 'No se pudo entregar el pedido a cocina.',
          },
        }).catch(retryError => onError(retryError, orderId));
      }
    }
  }
  return delivered;
}
