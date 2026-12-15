import { PrismaClient } from '@prisma/client';
import { getOperationalWindow } from './restaurant-operational-history';
import { SCHEDULED_RELEASED } from './scheduled-release-marker';

export type ScheduledPanelReview = 'OPENING_UNKNOWN' | 'HISTORY_INSUFFICIENT';

/** Observation only: never changes order state, queue membership or historical opening. */
export async function scheduledPanelReviews(
  db: PrismaClient,
  restaurantId: string,
  orders: Array<{ id: string; restaurantId: string; status: string; scheduledDeliveryAt: Date | null; scheduledShiftOpensAt: Date | null }>,
  now = new Date(),
): Promise<Map<string, ScheduledPanelReview>> {
  const candidates = orders.filter(order => order.restaurantId === restaurantId && order.status === 'PENDING' &&
    order.scheduledDeliveryAt && (!order.scheduledShiftOpensAt ||
      order.scheduledShiftOpensAt.getTime() + 15 * 60_000 <= now.getTime()));
  const result = new Map<string, ScheduledPanelReview>();
  if (!candidates.length) return result;

  let released: Set<string>;
  try {
    const markers = await db.orderTracking.findMany({
      where: { orderId: { in: candidates.map(order => order.id) }, notes: SCHEDULED_RELEASED },
      select: { orderId: true },
    });
    released = new Set(markers.map(marker => marker.orderId));
  } catch {
    // An unavailable observation must not hide a potentially actionable order.
    released = new Set();
  }
  await Promise.all(candidates.map(async order => {
    if (released.has(order.id)) return;
    if (!order.scheduledShiftOpensAt) {
      result.set(order.id, 'OPENING_UNKNOWN');
      return;
    }
    try {
      const end = new Date(order.scheduledShiftOpensAt.getTime() + 15 * 60_000);
      const history = await getOperationalWindow(db, restaurantId, order.scheduledShiftOpensAt, end);
      if (!history.covered) result.set(order.id, 'HISTORY_INSUFFICIENT');
    } catch {
      result.set(order.id, 'HISTORY_INSUFFICIENT');
    }
  }));
  return result;
}
