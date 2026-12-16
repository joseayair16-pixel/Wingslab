import { handoverOrderFromRestaurant } from './order-workflow.service';
import { logger } from '../utils/logger';

function fixture(statusAtWrite: string, handoverPin: string | null = null, handoverPinAttempts = 0) {
  const snapshot = {
    id: 'order', status: 'READY', paymentMethod: 'CASH', handoverPin, handoverPinAttempts,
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
    order: {
      findUnique: jest.fn(async () => ({ ...snapshot, restaurant: { ...snapshot.restaurant } })),
      update: jest.fn(async ({ data }: any) => { Object.assign(snapshot, data); return snapshot; }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (snapshot.id !== where.id || snapshot.handoverPin !== where.handoverPin ||
            snapshot.handoverPinAttempts !== where.handoverPinAttempts) return { count: 0 };
        snapshot.handoverPinAttempts = data.handoverPinAttempts?.increment === 1
          ? snapshot.handoverPinAttempts + 1
          : data.handoverPinAttempts;
        if (data.handoverPin !== undefined) snapshot.handoverPin = data.handoverPin;
        return { count: 1 };
      }),
    },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  return { prisma, tx, order, snapshot };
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

test('el log de agotamiento del PIN no expone el PIN anterior ni el nuevo', async () => {
  const f = fixture('READY', '1234', 2);
  const warning = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);

  await expect(handoverOrderFromRestaurant({
    prisma: f.prisma as any, restaurantUserId: 'owner', orderId: 'order', pin: '0000',
  })).rejects.toMatchObject({ code: 'PIN_RESET' });

  const logged = JSON.stringify(warning.mock.calls);
  const regeneratedPin = f.prisma.order.updateMany.mock.calls[0][0].data.handoverPin;
  expect(logged).not.toContain('1234');
  expect(logged).not.toContain(regeneratedPin);
  expect(regeneratedPin).toMatch(/^\d{4}$/);
  warning.mockRestore();
});

test('dos intentos PIN simultáneos no pueden perder el incremento del contador', async () => {
  const f = fixture('READY', '1234');
  const results = await Promise.allSettled([
    handoverOrderFromRestaurant({ prisma: f.prisma as any, restaurantUserId: 'owner', orderId: 'order', pin: '0000' }),
    handoverOrderFromRestaurant({ prisma: f.prisma as any, restaurantUserId: 'owner', orderId: 'order', pin: '9999' }),
  ]);

  expect(results.filter(result => result.status === 'rejected')).toHaveLength(2);
  expect(results.map(result => result.status === 'rejected' ? (result.reason as { code?: string }).code : null).sort())
    .toEqual(['INVALID_PIN', 'ORDER_STATE_CHANGED']);
  expect(f.snapshot.handoverPinAttempts).toBe(1);
});
