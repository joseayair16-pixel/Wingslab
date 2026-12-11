import { claimedOwnDeliveryActionById, completeUnassignedOwnDeliveryByRestaurant, unclaimedOwnDeliveryAction } from './own-delivery.service';
const claimVersion = '00000000-0000-4000-8000-000000000001';

function fixture() {
  const order: any = {
    id: 'order', restaurantId: 'restaurant', status: 'IN_TRANSIT', updatedAt: new Date(),
    fulfillmentType: 'DELIVERY', driverId: null, supportRestaurantId: null,
    deliveredByRestaurant: true, driverArrivedAtCustomer: new Date(), paymentMethod: 'CASH',
    restaurant: { hasOwnDelivery: true, userId: 'owner' },
  };
  let status = 'IN_TRANSIT';
  const tx: any = {
    $executeRawUnsafe: jest.fn(async () => 1),
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => [{ orderId: 'order', claimVersion }]),
    order: {
      findUnique: jest.fn(async () => order),
      findFirst: jest.fn(async () => order),
      updateMany: jest.fn(async ({ data }: any) => { status = data.status; return { count: 1 }; }),
      findUniqueOrThrow: jest.fn(async () => ({ ...order, status })),
    },
    orderTracking: { create: jest.fn(async () => ({})) },
    deliveryToken: {
      findUnique: jest.fn(async () => ({ id: 'token', expiresAt: new Date(Date.now() + 60000), order })),
      delete: jest.fn(async () => ({})),
      deleteMany: jest.fn(async () => ({})),
    },
  };
  const db = { $transaction: async (fn: any) => {
    const before = status;
    try { return await fn(tx); } catch (error) { status = before; throw error; }
  } };
  return { db, tx, status: () => status };
}

test('authenticated by-ID delivery audits the session subject after the transition', async () => {
  const f = fixture();
  await claimedOwnDeliveryActionById(f.db, 'verified-driver', 'order', 'deliver', { claimVersion, cashReceived: true, actorUserId: 'forged' });
  expect(f.tx.$executeRaw).toHaveBeenCalledTimes(1);
  const args = f.tx.$executeRaw.mock.calls[0];
  expect(args).toContain('verified-driver');
  expect(args).not.toContain('forged');
  expect(f.tx.order.updateMany.mock.invocationCallOrder[0]).toBeLessThan(f.tx.$executeRaw.mock.invocationCallOrder[0]);
});

test('audit failure aborts the by-ID transaction before tracking and token deletion', async () => {
  const f = fixture();
  f.tx.$executeRaw.mockRejectedValueOnce(new Error('audit unavailable'));
  await expect(claimedOwnDeliveryActionById(f.db, 'driver', 'order', 'deliver', { claimVersion, cashReceived: true })).rejects.toThrow('audit unavailable');
  expect(f.status()).toBe('IN_TRANSIT');
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
  expect(f.tx.deliveryToken.deleteMany).not.toHaveBeenCalled();
});

test('restaurant emergency auditing is opt-in and fails closed when enabled', async () => {
  const f = fixture();
  f.tx.$executeRaw.mockRejectedValueOnce(new Error('audit unavailable'));
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', 'order',
    { emergency: true, reason: 'Synthetic emergency', cashReceived: true },
    { auditAccountConfirmation: true })).rejects.toThrow('audit unavailable');
  expect(f.status()).toBe('IN_TRANSIT');
  expect(f.tx.$executeRaw.mock.calls[0]).toContain('owner');
  expect(f.tx.$executeRaw.mock.calls[0]).toContain('RESTAURANT_EMERGENCY');
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
});

test('legacy restaurant emergency and bearer delivery do not access audit table', async () => {
  const restaurant = fixture();
  await completeUnassignedOwnDeliveryByRestaurant(restaurant.db, 'owner', 'order',
    { emergency: true, reason: 'Synthetic emergency', cashReceived: true });
  expect(restaurant.tx.$executeRaw).not.toHaveBeenCalled();
  const bearer = fixture();
  bearer.tx.$queryRaw.mockResolvedValueOnce([]);
  await unclaimedOwnDeliveryAction(bearer.db, 'a'.repeat(43), 'deliver', { cashReceived: true });
  expect(bearer.tx.$executeRaw).not.toHaveBeenCalled();
});

test('account-enabled normal restaurant confirmation audits the verified owner as RESTAURANT', async () => {
  const f = fixture();
  await completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', 'order',
    { cashReceived: true }, { auditAccountConfirmation: true });
  expect(f.tx.order.findFirst.mock.calls[0][0].where.restaurant.userId).toBe('owner');
  expect(f.tx.$executeRaw.mock.calls[0]).toContain('owner');
  expect(f.tx.$executeRaw.mock.calls[0]).toContain('RESTAURANT');
  expect(f.tx.$executeRaw.mock.calls[0]).not.toContain('RESTAURANT_EMERGENCY');
});

test('normal restaurant audit failure rolls back before tracking and token deletion', async () => {
  const f = fixture();
  f.tx.$executeRaw.mockRejectedValueOnce(new Error('audit unavailable'));
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', 'order',
    { cashReceived: true }, { auditAccountConfirmation: true })).rejects.toThrow('audit unavailable');
  expect(f.status()).toBe('IN_TRANSIT');
  expect(f.tx.orderTracking.create).not.toHaveBeenCalled();
  expect(f.tx.deliveryToken.deleteMany).not.toHaveBeenCalled();
});

test('unauthorized restaurant cannot update or audit', async () => {
  const f = fixture();
  f.tx.order.findFirst.mockResolvedValueOnce(null);
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'other', 'order',
    { cashReceived: true }, { auditAccountConfirmation: true })).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  expect(f.tx.order.updateMany).not.toHaveBeenCalled();
  expect(f.tx.$executeRaw).not.toHaveBeenCalled();
});

test('unauthorized driver and failed conditional update never audit', async () => {
  const unauthorized = fixture();
  unauthorized.tx.$queryRaw.mockResolvedValueOnce([]);
  await expect(claimedOwnDeliveryActionById(unauthorized.db, 'other', 'order', 'deliver', { claimVersion, cashReceived: true })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
  expect(unauthorized.tx.$executeRaw).not.toHaveBeenCalled();
  const stale = fixture();
  stale.tx.order.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(claimedOwnDeliveryActionById(stale.db, 'driver', 'order', 'deliver', { claimVersion, cashReceived: true })).rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(stale.tx.$executeRaw).not.toHaveBeenCalled();
});
