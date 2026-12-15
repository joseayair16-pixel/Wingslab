import { getRedis } from '../config/redis';

// La cola es una instantánea: PostgreSQL filtra miembros obsoletos o ajenos,
// pero el orden siempre procede de Redis. Los errores de Redis se propagan.
export async function readReviewQueue(
  restaurantId: string,
  orders: { findMany: (args: any) => PromiseLike<{ id: string }[]> },
): Promise<string[]> {
  const ids = await getRedis().zrange(`restaurant:queue:${restaurantId}`, 0, -1);
  if (!ids.length) return [];
  const pending = await orders.findMany({
    where: { id: { in: ids }, restaurantId, status: 'PENDING' },
    select: { id: true },
  });
  const valid = new Set(pending.map(order => order.id));
  return ids.filter(id => valid.has(id));
}
