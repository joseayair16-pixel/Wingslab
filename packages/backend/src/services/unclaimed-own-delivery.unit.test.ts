import { readUnclaimedOwnTicket, unclaimedOwnDeliveryAction } from './own-delivery.service';

const token = 'a'.repeat(43);
function fixture() {
  const order = {
    id: 'order', restaurantId: 'restaurant', status: 'READY', updatedAt: new Date(),
    fulfillmentType: 'DELIVERY', driverId: null, supportRestaurantId: null,
    deliveredByRestaurant: true, paymentMethod: 'CASH',
    deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012',
    restaurant: { hasOwnDelivery: true }, customer: { user: { id: 'customer' } },
  };
  const row = { id: 'token', order, expiresAt: new Date(Date.now() + 60000) };
  const db: any = {
    deliveryToken: { findUnique: jest.fn(async () => row) },
    $executeRawUnsafe: jest.fn(async () => undefined),
    $queryRaw: jest.fn(async () => []),
    order: { updateMany: jest.fn(async () => ({ count: 1 })), findUniqueOrThrow: jest.fn(async () => order) },
    orderTracking: { create: jest.fn(async () => undefined) },
  };
  db.$transaction = (fn: any) => fn(db);
  return { db, row, order };
}

test('reads a sanitized snapshot only after the shared lock, revalidation and claim check', async () => {
  const { db } = fixture();
  const result = await readUnclaimedOwnTicket(db, token);
  expect(result).not.toHaveProperty('deliveryPin');
  expect(result).not.toHaveProperty('handoverPin');
  expect(result).not.toHaveProperty('pickupPin');
  expect(db.deliveryToken.findUnique).toHaveBeenCalledTimes(2);
  expect(db.$executeRawUnsafe).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', 'own-delivery:order');
  expect(db.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(db.deliveryToken.findUnique.mock.invocationCallOrder[1]);
  expect(db.deliveryToken.findUnique.mock.invocationCallOrder[1]).toBeLessThan(db.$queryRaw.mock.invocationCallOrder[0]);
});

test.each(['start', 'arrive', 'location', 'deliver'] as const)('claimed ticket cannot perform %s, including no-ops', async action => {
  const { db } = fixture();
  db.$queryRaw.mockResolvedValue([{ orderId: 'order' }]);
  await expect(unclaimedOwnDeliveryAction(db, token, action)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
  expect(db.order.updateMany).not.toHaveBeenCalled();
  expect(db.orderTracking.create).not.toHaveBeenCalled();
});

test('claimed ticket cannot be read', async () => {
  const { db } = fixture();
  db.$queryRaw.mockResolvedValue([{ orderId: 'order' }]);
  await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
});

test('revocation while waiting is revalidated before checking the claim', async () => {
  const { db } = fixture();
  db.deliveryToken.findUnique.mockResolvedValueOnce(fixture().row).mockResolvedValueOnce(null);
  await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
  expect(db.$queryRaw).not.toHaveBeenCalled();
});

test('a token switched to another order while waiting cannot cross lock keys', async () => {
  const { db, row } = fixture();
  db.deliveryToken.findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({
    ...row, order: { ...row.order, id: 'other-order' },
  });
  await expect(unclaimedOwnDeliveryAction(db, token, 'start')).rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(db.$queryRaw).not.toHaveBeenCalled();
  expect(db.order.updateMany).not.toHaveBeenCalled();
});

test('expiry while waiting prevents the read', async () => {
  const { db, row } = fixture();
  db.deliveryToken.findUnique.mockResolvedValueOnce(row).mockResolvedValueOnce({ ...row, expiresAt: new Date(0) });
  await expect(readUnclaimedOwnTicket(db, token)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
  expect(db.$queryRaw).not.toHaveBeenCalled();
});

test('missing claim table fails closed rather than granting bearer access', async () => {
  const { db } = fixture();
  db.$queryRaw.mockRejectedValue(new Error('relation does not exist'));
  await expect(unclaimedOwnDeliveryAction(db, token, 'start')).rejects.toThrow('relation does not exist');
  expect(db.order.updateMany).not.toHaveBeenCalled();
});

test('unclaimed start updates after the check and returns no PINs', async () => {
  const { db } = fixture();
  const result = await unclaimedOwnDeliveryAction(db, token, 'start');
  expect(result.changed).toBe(true);
  expect(result.order).not.toHaveProperty('deliveryPin');
  expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.order.updateMany.mock.invocationCallOrder[0]);
});
