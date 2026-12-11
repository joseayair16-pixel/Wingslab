import { handoverOrderFromRestaurant } from './order-workflow.service';

function fixture(statusAtWrite: string) {
  const snapshot = {
    id: 'order', status: 'READY', paymentMethod: 'CASH', handoverPin: null,
    restaurant: { userId: 'owner' },
  };
  const order = { ...snapshot, status: statusAtWrite, noShowReleasedAt: statusAtWrite === 'DELIVERED' ? new Date() : null };
  const tx = {
    order: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (order.status !== where.status || order.noShowReleasedAt !== where.noShowReleasedAt ||
            order.paymentMethod !== where.paymentMethod || order.handoverPin !== where.handoverPin) return { count: 0 };
        Object.assign(order, data);
        return { count: 1 };
      }),
      findUniqueOrThrow: jest.fn(async () => order),
    },
    orderTracking: { create: jest.fn() },
  };
  const prisma = {
    order: { findUnique: jest.fn(async () => snapshot) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  return { prisma, tx, order };
}

test('una lectura READY antigua no revierte una recuperación ni marca efectivo pagado', async () => {
  const f = fixture('DELIVERED');
  await expect(handoverOrderFromRestaurant({ prisma: f.prisma as any, restaurantUserId: 'owner', orderId: 'order' }))
    .rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(f.order.status).toBe('DELIVERED');
  expect(f.order).not.toHaveProperty('paymentStatus');
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
});

test('handover normal desde READY sigue funcionando', async () => {
  const f = fixture('READY');
  const result = await handoverOrderFromRestaurant({ prisma: f.prisma as any, restaurantUserId: 'owner', orderId: 'order' });
  expect(result).toMatchObject({ status: 'PICKED_UP', paymentStatus: 'COMPLETED' });
  expect(f.tx.orderTracking.create).toHaveBeenCalledTimes(1);
});
