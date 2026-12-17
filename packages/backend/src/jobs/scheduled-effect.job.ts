import cron from 'node-cron';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../config/database';
import { dequeueRestaurantOrder, enqueueRestaurantOrder, getRestaurantQueue } from '../services/order-workflow.service';
import { dispatchScheduledEffects, sendScheduledEffectPush, type ScheduledEffectHandlers } from '../services/scheduled-effect-outbox';
import { SCHEDULED_RELEASED } from '../services/scheduled-release-marker';
import { emitNotification } from '../services/socket.service';
import { createScheduledQueueReconciler } from './scheduled-queue-reconciliation';

/** State is authoritative; an outbox record is an intent, not permission to
 * resurrect an order which has since left PENDING. */
export function scheduledEffectHandlers(db: PrismaClient, io: FastifyInstance['io'] | undefined): ScheduledEffectHandlers {
  async function current(orderId: string) {
    return db.order.findUnique({
      where: { id: orderId },
      select: {
        id: true, status: true, restaurantId: true, orderReference: true, createdAt: true,
        scheduledDeliveryAt: true, totalAmount: true, paymentMethod: true,
        restaurant: { select: { userId: true, name: true } },
        customer: { select: { userId: true, user: { select: { name: true, lastName: true } } } },
      },
    });
  }
  async function released(orderId: string) {
    return Boolean(await db.orderTracking.findFirst({ where: { orderId, notes: SCHEDULED_RELEASED }, select: { id: true } }));
  }
  return {
    QUEUE: async effect => {
      const order = await current(effect.orderId);
      if (!order) throw new Error('Pedido programado no encontrado.');
      if (effect.decision !== 'RELEASE' || order.status !== 'PENDING' || !order.scheduledDeliveryAt || !await released(order.id)) {
        if (order.status !== 'PENDING') await dequeueRestaurantOrder(order.restaurantId, order.id, { throwOnError: true });
        return;
      }
      await enqueueRestaurantOrder(order.restaurantId, order.id, order.createdAt, { throwOnError: true, onlyIfAbsent: true });
      // Close the common commit/enqueue race. A crash in this gap remains
      // possible even with the independently persisted removal intent.
      const after = await current(effect.orderId);
      if (!after || after.status !== 'PENDING') {
        await dequeueRestaurantOrder(order.restaurantId, order.id, { throwOnError: true });
      }
    },
    SOCKET: async effect => {
      const order = await current(effect.orderId);
      if (!order) throw new Error('Pedido programado no encontrado.');
      if (effect.decision === 'RELEASE') {
        if (order.status !== 'PENDING' || !order.scheduledDeliveryAt || !await released(order.id)) return;
        if (!io) throw new Error('Socket no disponible.');
        const queue = await getRestaurantQueue(order.restaurantId);
        const position = queue.find(item => item.orderId === order.id)?.position;
        if (!position) throw new Error('Pedido aún no disponible en cola.');
        emitNotification(io, order.restaurant.userId, 'RESTAURANT', 'order:created', {
          orderId: order.id, orderReference: order.orderReference, totalAmount: order.totalAmount,
          paymentMethod: order.paymentMethod,
          customerName: [order.customer.user.name, order.customer.user.lastName].filter(Boolean).join(' ').trim() || 'Cliente WingsLab',
          queuePosition: position,
          queueLength: queue.length, isScheduledByCustomer: true, scheduledDeliveryAt: order.scheduledDeliveryAt,
        }, { requestId: `scheduled-release-${order.id}`, orderId: order.id });
      } else if (order.status === 'REJECTED') {
        if (!io) throw new Error('Socket no disponible.');
        emitNotification(io, order.customer.userId, 'CUSTOMER', 'order:rejected',
          { orderId: order.id, status: 'REJECTED', message: 'El negocio no abrió a tiempo para tu pedido programado.' },
          { requestId: `scheduled-reject-${order.id}`, orderId: order.id });
      }
    },
    PUSH: async effect => {
      const order = await current(effect.orderId);
      if (!order) throw new Error('Pedido programado no encontrado.');
      if (effect.decision === 'RELEASE') {
        if (order.status !== 'PENDING' || !order.scheduledDeliveryAt || !await released(order.id)) return;
        await sendScheduledEffectPush(order.restaurant.userId, {
          title: 'Pedido programado para revisar',
          body: `Pedido ${order.orderReference} — el cliente indicó ${order.scheduledDeliveryAt.toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}.`,
          icon: '/app-icon-192.png', badge: '/badge.png', requireInteraction: true,
          tag: `new-order-${order.id}`, data: { orderId: order.id, event: 'order:created', url: `/?orderId=${order.id}` },
        });
      } else if (order.status === 'REJECTED') {
        await sendScheduledEffectPush(order.customer.userId, {
          title: 'Pedido programado rechazado',
          body: `${order.restaurant.name} no abrió a tiempo para atender tu pedido.`,
          tag: `scheduled-reject-${order.id}`, data: { orderId: order.id, status: 'REJECTED', event: 'order:rejected', url: `/?orderId=${order.id}` },
        });
      }
    },
  };
}

export function startScheduledEffectWorker(fastify: FastifyInstance): void {
  let running: Promise<void> | undefined;
  const reconcile = createScheduledQueueReconciler(
    prisma, scheduledEffectHandlers(prisma, fastify.io).QUEUE,
    (error, orderId) => fastify.log.error({ error, orderId }, 'No se pudo reconciliar la cola de programados'),
  );
  const task = cron.schedule('*/5 * * * * *', () => {
    if (running) return;
    running = (async () => {
      try {
        await reconcile();
      } catch (error) {
        fastify.log.error({ error }, 'No se pudo consultar la reconciliación de programados');
      }
      await dispatchScheduledEffects(prisma, scheduledEffectHandlers(prisma, fastify.io), (error, effect) => {
        fastify.log.error({ error, orderId: effect.orderId, channel: effect.channel }, 'Efecto programado pendiente de reintento');
      });
    })().catch(error => {
      fastify.log.error({ error }, 'No se pudo procesar el outbox de programados');
    }).finally(() => { running = undefined; });
  });
  fastify.addHook('onClose', async () => { task.stop(); await running; });
}
