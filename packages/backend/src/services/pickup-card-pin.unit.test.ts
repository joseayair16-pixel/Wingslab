import { completePickupByRestaurant } from './order-workflow.service';

const base = {
  id: 'synthetic', restaurantId: 'r', status: 'READY', fulfillmentType: 'PICKUP',
  paymentMethod: 'CREDIT_CARD', pickupPin: null, restaurant: { userId: 'owner' },
  handoverPinAttempts: 0,
};

function makeDb(order: typeof base) {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    restaurant: { findUnique: jest.fn().mockResolvedValue({ userId: 'owner' }) },
    order: { findUnique: jest.fn().mockResolvedValue(order), update: jest.fn().mockResolvedValue({}) },
    orderTracking: { create: jest.fn() },
  };
  return { tx, db: { $transaction: jest.fn(async (fn: any) => fn(tx)) } as any };
}

test('un pedido anterior pagado sin PIN genera uno y no se entrega', async () => {
  const { db, tx } = makeDb(base);
  await expect(completePickupByRestaurant({ prisma: db, restaurantUserId: 'owner', orderId: 'synthetic' }))
    .rejects.toMatchObject({ code: 'PIN_RESET' });
  expect(tx.order.update.mock.calls[0][0].data.pickupPin).toMatch(/^\d{4}$/);
  expect(tx.orderTracking.create).not.toHaveBeenCalled();
});

test('un PIN incorrecto no confirma la recolección', async () => {
  const { db, tx } = makeDb({ ...base, pickupPin: '0042' } as any);
  await expect(completePickupByRestaurant({ prisma: db, restaurantUserId: 'owner', orderId: 'synthetic', pin: '1234' }))
    .rejects.toMatchObject({ code: 'INVALID_PIN' });
  expect(tx.order.update).toHaveBeenCalledWith(expect.objectContaining({ data: { handoverPinAttempts: 1 } }));
  expect(tx.orderTracking.create).not.toHaveBeenCalled();
});
