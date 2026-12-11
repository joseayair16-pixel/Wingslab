import { completePickupByRestaurant } from './order-workflow.service';

function fixture(overrides: Record<string, unknown> = {}) {
  const order: any = { id: 'synthetic', restaurantId: 'r', status: 'READY', fulfillmentType: 'PICKUP', paymentMethod: 'CREDIT_CARD', pickupPin: '0042', handoverPinAttempts: 0, ...overrides };
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    restaurant: { findUnique: jest.fn().mockResolvedValue({ userId: 'owner' }) },
    order: {
      findUnique: jest.fn().mockImplementation(async () => ({ ...order })),
      update: jest.fn().mockImplementation(async ({ data }: any) => Object.assign(order, data)),
    },
    orderTracking: { create: jest.fn().mockResolvedValue({}) },
  };
  const db: any = { $transaction: jest.fn(async (fn: any, _options: any) => fn(tx)) };
  const run = (pin?: string) => completePickupByRestaurant({ prisma: db, restaurantUserId: 'owner', orderId: order.id, pin });
  return { order, tx, db, run };
}

test('los intentos y el reinicio se confirman antes de devolver el error', async () => {
  const f = fixture();
  for (let i = 1; i <= 2; i++) {
    await expect(f.run('1111')).rejects.toMatchObject({ code: 'INVALID_PIN' });
    expect(f.order.handoverPinAttempts).toBe(i);
  }
  await expect(f.run('1111')).rejects.toMatchObject({ code: 'PIN_RESET' });
  expect(f.order.handoverPinAttempts).toBe(0);
  expect(f.order.pickupPin).toMatch(/^\d{4}$/);
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
  expect(f.db.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'ReadCommitted' });
  expect(f.tx.$queryRaw).toHaveBeenCalledTimes(6);
});

test.each([null, '', '   ', 'AB12'])('PIN legacy %s se reinicia sin completar', async (pickupPin) => {
  const f = fixture({ pickupPin });
  await expect(f.run()).rejects.toMatchObject({ code: 'PIN_RESET' });
  expect(f.order.pickupPin).toMatch(/^\d{4}$/);
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
});

test('confirmación única y reintento rechazado', async () => {
  const f = fixture();
  await f.run('0042');
  await expect(f.run('0042')).rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
  expect(f.tx.orderTracking.create).toHaveBeenCalledTimes(1);
});

test('efectivo sin PIN mantiene el comportamiento', async () => {
  const f = fixture({ paymentMethod: 'CASH', pickupPin: null });
  await f.run();
  expect(f.order).toMatchObject({ status: 'COMPLETED', paymentStatus: 'COMPLETED' });
});

test('propietario ajeno no modifica el pedido', async () => {
  const f = fixture();
  f.tx.restaurant.findUnique.mockResolvedValue({ userId: 'other' });
  await expect(f.run('0042')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(f.tx.order.update).not.toHaveBeenCalled();
});
