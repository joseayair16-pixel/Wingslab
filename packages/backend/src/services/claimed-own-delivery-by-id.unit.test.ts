import { claimedOwnDeliveryActionById, readClaimedOwnDeliveryById } from './own-delivery.service';
const claimVersion = '00000000-0000-4000-8000-000000000001';

function fixture(owner = true) {
  const order: any = {
    id: 'order', restaurantId: 'restaurant', status: 'READY', updatedAt: new Date(),
    fulfillmentType: 'DELIVERY', driverId: null, supportRestaurantId: null,
    deliveredByRestaurant: true, deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012',
    restaurant: { hasOwnDelivery: true }, customer: { user: { id: 'customer' } },
  };
  const tx: any = {
    $executeRawUnsafe: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => owner ? [{ orderId: 'order', claimVersion }] : []),
    order: {
      findUnique: jest.fn(async (_args: any) => order),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findUniqueOrThrow: jest.fn(async () => order),
    },
    orderTracking: { create: jest.fn(async () => ({})) },
    deliveryToken: { deleteMany: jest.fn(async () => ({})) },
  };
  return { tx, db: { $transaction: (fn: any) => fn(tx) } };
}

test('owner reads by order without a token and without either PIN', async () => {
  const { db, tx } = fixture();
  const result = await readClaimedOwnDeliveryById(db, 'subject', 'order');
  expect(result).not.toHaveProperty('deliveryPin');
  expect(result).not.toHaveProperty('handoverPin');
  expect(result).not.toHaveProperty('pickupPin');
  expect(result.claimVersion).toBe(claimVersion);
  expect(tx.order.findUnique.mock.calls[0][0].select.restaurant.select.contactPhone).toBe(true);
  expect(tx.order.findUnique.mock.calls[0][0].select.customer.select.user.select.lastName).toBe(true);
  expect(tx.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
});

test('unowned or inactive claim cannot read or mutate an order', async () => {
  const { db, tx } = fixture(false);
  await expect(readClaimedOwnDeliveryById(db, 'other', 'order')).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
  await expect(claimedOwnDeliveryActionById(db, 'other', 'order', 'start', { claimVersion })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
  expect(tx.order.findUnique).not.toHaveBeenCalled();
  expect(tx.order.updateMany).not.toHaveBeenCalled();
});

test('owner action does not require a valid QR and strips PINs from result', async () => {
  const { db } = fixture();
  const result = await claimedOwnDeliveryActionById(db, 'subject', 'order', 'start', { claimVersion });
  expect(result.changed).toBe(true);
  expect(result.order).not.toHaveProperty('deliveryPin');
  expect(result.order).not.toHaveProperty('handoverPin');
  expect(result.order).not.toHaveProperty('pickupPin');
});

test.each(['start', 'arrive', 'location', 'deliver'] as const)('%s fails closed without an observed version or with stale version', async action => {
  const { db, tx } = fixture();
  await expect(claimedOwnDeliveryActionById(db, 'subject', 'order', action)).rejects.toMatchObject({ code: 'CLAIM_VERSION_REQUIRED' });
  await expect(claimedOwnDeliveryActionById(db, 'subject', 'order', action, { claimVersion: 'invalid' })).rejects.toMatchObject({ code: 'CLAIM_VERSION_REQUIRED' });
  await expect(claimedOwnDeliveryActionById(db, 'subject', 'order', action, { claimVersion: '00000000-0000-4000-8000-000000000002' })).rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
  expect(tx.order.updateMany).not.toHaveBeenCalled();
  expect(tx.orderTracking.create).not.toHaveBeenCalled();
});

test('same driver after simulated reassignment cannot reuse the earlier version', async () => {
  const { db, tx } = fixture();
  const oldVersion = (await readClaimedOwnDeliveryById(db, 'subject', 'order')).claimVersion;
  tx.$queryRaw.mockResolvedValue([{ orderId: 'order', claimVersion: '00000000-0000-4000-8000-000000000002' }]);
  await expect(claimedOwnDeliveryActionById(db, 'subject', 'order', 'start', { claimVersion: oldVersion }))
    .rejects.toMatchObject({ code: 'CLAIM_CHANGED' });
  expect(tx.order.updateMany).not.toHaveBeenCalled();
});
