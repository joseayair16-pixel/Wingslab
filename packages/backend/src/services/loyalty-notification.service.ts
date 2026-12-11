import type { Prisma } from '@prisma/client';
import type { NotificationPayload } from './notification-types';

type Event = 'stamp' | 'completed' | 'reward';

export function loyaltyNotification(event: Event, sourceId: string, stamps?: number, goal?: number): NotificationPayload {
  const remaining = Math.max(0, (goal ?? 0) - (stamps ?? 0));
  const content = event === 'stamp'
    ? { title: '¡Sumaste un sello!', body: `Tienes ${stamps} de ${goal} sellos. ${remaining === 1 ? 'Te falta 1 sello' : `Te faltan ${remaining} sellos`} para completar tu tarjeta.` }
    : event === 'completed'
      ? { title: '¡Tarjeta completa!', body: 'Completaste tu tarjeta de fidelidad. ¡Gracias por tu compra!' }
      : { title: '¡Recompensa aplicada!', body: 'Tu recompensa de fidelidad fue aplicada. ¡Gracias por tu compra!' };
  return { ...content, tag: `loyalty:${event}:${sourceId}`, data: { event: `loyalty:${event}`, url: '/cuenta', loyaltySourceId: sourceId } };
}

/** Must run in the same transaction as the movement; failures abort that movement. */
export async function enqueueLoyaltyNotification(tx: Prisma.TransactionClient, customerId: string, event: Event, sourceId: string, stamps?: number, goal?: number) {
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { userId: true } });
  const payload = loyaltyNotification(event, sourceId, stamps, goal);
  const dedupeKey = `loyalty:${customer.userId}:${event}:${sourceId}`;
  await tx.notificationRetry.upsert({
    where: { dedupeKey },
    update: {},
    create: { userId: customer.userId, dedupeKey, payload: JSON.stringify(payload), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), maxAttempts: 12 },
  });
}

/** Remove pending local-visit notifications when the movement is reversed. */
export async function cancelLoyaltyVisitNotifications(tx: Prisma.TransactionClient, customerId: string, visitId: string) {
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { userId: true } });
  await tx.notificationRetry.deleteMany({ where: { dedupeKey: { in: (['stamp', 'completed', 'reward'] as Event[]).map(event => `loyalty:${customer.userId}:${event}:${visitId}`) } } });
}
