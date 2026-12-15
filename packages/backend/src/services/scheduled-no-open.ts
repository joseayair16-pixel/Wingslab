import { OrderStatus, PrismaClient } from '@prisma/client';
import { isAppError } from '../errors/app-error';
import { updateOrderStatusByRestaurant } from './order-workflow.service';

export { SCHEDULED_RELEASED } from './scheduled-release-marker';
export const SCHEDULED_NO_OPEN_REJECTED = 'Pedido programado rechazado: el negocio no abrió a tiempo.';

/**
 * Process one restaurant independently. Call after attempting automatic opening.
 * The workflow rechecks every condition under database locks; this query is only
 * a candidate scan. No notifications are sent before the workflow commits.
 */
export async function rejectScheduledOrdersForLateOpening(
  prisma: PrismaClient,
  restaurant: { id: string; userId: string },
  now = new Date(),
): Promise<number> {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Order"
    WHERE "restaurantId" = ${restaurant.id}
      AND status = 'PENDING'
      AND "scheduledDeliveryAt" IS NOT NULL
      AND "scheduledShiftOpensAt" <= ${new Date(now.getTime() - 15 * 60_000)}
  `;
  let rejected = 0;
  for (const candidate of candidates) {
    try {
      await updateOrderStatusByRestaurant({
        prisma,
        restaurantUserId: restaurant.userId,
        orderId: candidate.id,
        nextStatus: OrderStatus.REJECTED,
        trackingNote: SCHEDULED_NO_OPEN_REJECTED,
        scheduledNoOpenGuard: { restaurantId: restaurant.id, now },
      });
      rejected++;
    } catch (error) {
      if (isAppError(error) && (error.code === 'SCHEDULED_NO_OPEN_INELIGIBLE' ||
          error.code === 'INVALID_ORDER_TRANSITION' || error.code === 'ORDER_STATE_CHANGED')) continue;
      throw error;
    }
  }
  return rejected;
}
