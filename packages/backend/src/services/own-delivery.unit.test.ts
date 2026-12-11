import { claimedOwnDeliveryAction, completeUnassignedOwnDeliveryByRestaurant, prepareOwnDelivery, unclaimedOwnDeliveryAction, resolveOwnTicket } from './own-delivery.service';
import { getOrCreateDeliveryToken, readDeliveryToken } from './delivery-token.service';
import { hashToken } from '../utils/crypto';

const ID = 'cmwgzrpnm0047orggilrr3fxu', TOKEN = 't'.repeat(43);
function fixture(status = 'READY', orderId = ID) {
  let order: any = { id: orderId, status, updatedAt: new Date(1), fulfillmentType: 'DELIVERY', driverId: null,
    supportRestaurantId: null, deliveredByRestaurant: true, paymentMethod: 'CASH', paymentStatus: 'PENDING',
    totalAmount: 163, driverArrivedAtCustomer: null, latitude: 19.433, longitude: -99.134,
    restaurant: { id: 'restaurant', userId: 'owner', hasOwnDelivery: true, latitude: 19.4326, longitude: -99.1332 },
    customer: { user: { id: 'customer' } } };
  let row: any = { id: 'nonce', orderId: ID, token: hashToken(TOKEN), expiresAt: new Date(Date.now() + 60000) };
  const history: any[] = [];
  const db: any = {
    $executeRawUnsafe: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => []),
    order: {
      findFirst: jest.fn(async ({ where }) => where.restaurant.userId === 'owner' ? structuredClone(order) : null),
      findUniqueOrThrow: jest.fn(async () => structuredClone(order)),
      update: jest.fn(async ({ data }) => { order = { ...order, ...data, updatedAt: new Date() }; return structuredClone(order); }),
      updateMany: jest.fn(async ({ where, data }) => {
        if (order.status !== where.status || +order.updatedAt !== +where.updatedAt) return { count: 0 };
        order = { ...order, ...data, updatedAt: new Date() }; return { count: 1 };
      }),
    },
    orderTracking: { create: jest.fn(async ({ data }) => { history.push(data); return data; }) },
    deliveryToken: {
      findUnique: jest.fn(async ({ where }) => row && (where.orderId === row.orderId || where.token === row.token) ? { ...structuredClone(row), order: structuredClone(order) } : null),
      create: jest.fn(async ({ data }) => { row = data; return data; }),
      delete: jest.fn(async () => { row = null; }),
      deleteMany: jest.fn(async () => { row = null; }),
    },
  };
  db.$transaction = async (fn: any) => {
    const oldOrder = structuredClone(order), oldRow = structuredClone(row), length = history.length;
    try { return await fn(db); } catch (e) { order = oldOrder; row = oldRow; history.splice(length); throw e; }
  };
  return { db, history, order: () => order, setOrder: (data: any) => { order = { ...order, ...data }; }, setToken: (data: any) => { row = data; } };
}
beforeEach(() => { process.env.DATABASE_ENCRYPTION_KEY = 'independent-hermetic-key-'.repeat(3); });
test('QR assignment refuses wrong owner and unready orders', async () => {
  const f = fixture('PREPARING');
  await expect(prepareOwnDelivery(f.db, 'owner', ID)).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
  await expect(prepareOwnDelivery(f.db, 'other-owner', ID)).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  expect(f.db.order.update).not.toHaveBeenCalled();
});
test('emergency completion requires a reason and explicit cash confirmation, without driver arrival', async () => {
  const f = fixture('IN_TRANSIT');
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, { emergency: true, reason: 'corto' })).rejects.toMatchObject({ code: 'EMERGENCY_REASON_REQUIRED' });
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, { emergency: true, reason: 'Teléfono sin batería' })).rejects.toMatchObject({ code: 'CASH_CONFIRMATION_REQUIRED' });
  const order = await completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, { emergency: true, reason: 'Teléfono sin batería', cashReceived: true });
  expect(order.status).toBe('DELIVERED');
  expect(f.history[0].notes).toContain('Teléfono sin batería');
  expect(f.db.deliveryToken.deleteMany).toHaveBeenCalled();
});
test('emergency completion for non-cash orders retains the existing PIN exception', async () => {
  const f = fixture('IN_TRANSIT');
  f.setOrder({ paymentMethod: 'CREDIT_CARD', deliveryPin: '1234' });
  const body = { emergency: true, reason: 'Teléfono sin batería' };
  const order = await completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, body);
  expect(order.status).toBe('DELIVERED');
  expect(f.history[0].notes).toContain('owner');
});
test('a real restaurant-owned ready order can use the QR flow without a test-ID allowlist', async () => {
  const f = fixture('READY', 'wl_order_ready');
  f.setToken(null);
  f.setOrder({ deliveredByRestaurant: false });
  const result = await prepareOwnDelivery(f.db, 'owner', 'wl_order_ready');
  expect(result.order.status).toBe('READY');
  expect(result.order.deliveredByRestaurant).toBe(true);
});
test('own-delivery projections are passed to Prisma as select, never as include', async () => {
  const f = fixture();
  f.setToken(null);
  await prepareOwnDelivery(f.db, 'owner', ID);

  for (const call of f.db.order.findFirst.mock.calls) {
    expect(call[0]).toHaveProperty('select');
    expect(call[0]).not.toHaveProperty('include');
    expect(call[0].select.restaurant.select.hasOwnDelivery).toBe(true);
    expect(call[0].select.restaurant.select.userId).toBe(true);
    expect(call[0].select.customer.select.user.select.id).toBe(true);
    expect(call[0].select.customer.select.user.select).not.toHaveProperty('passwordHash');
  }
  for (const call of f.db.order.findUniqueOrThrow.mock.calls) {
    expect(call[0]).toHaveProperty('select');
    expect(call[0]).not.toHaveProperty('include');
  }
});
test('tokens reuse a valid QR, rotate after expiry and GET never creates', async () => {
  const f = fixture(); f.setToken(null);
  expect(await readDeliveryToken(f.db, ID)).toBeNull();
  const first = await getOrCreateDeliveryToken(f.db, ID);
  expect((await getOrCreateDeliveryToken(f.db, ID)).tokenStr).toBe(first.tokenStr);
  expect(f.db.deliveryToken.create).toHaveBeenCalledTimes(1);
  f.setToken({ id: 'expired', orderId: ID, token: hashToken(first.tokenStr), expiresAt: new Date(0) });
  const next = await getOrCreateDeliveryToken(f.db, ID);
  expect(next.tokenStr).not.toBe(first.tokenStr);
  await expect(resolveOwnTicket(f.db, first.tokenStr)).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
});
test('preparing a QR keeps READY; repeated assignment reuses it without duplicate history', async () => {
  const f = fixture(); f.setToken(null); f.setOrder({ deliveredByRestaurant: false });
  const first = await prepareOwnDelivery(f.db, 'owner', ID);
  expect(first.order.status).toBe('READY');
  const second = await prepareOwnDelivery(f.db, 'owner', ID);
  expect(second.token.tokenStr).toBe(first.token.tokenStr);
  expect(f.history).toHaveLength(1);
});
test('preparing a QR rejects a stale order before creating or rotating a token', async () => {
  const f = fixture(); f.setToken(null); f.setOrder({ deliveredByRestaurant: false });
  f.db.order.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(prepareOwnDelivery(f.db, 'owner', ID)).rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(f.db.deliveryToken.create).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.delete).not.toHaveBeenCalled();
  expect(f.history).toHaveLength(0);
});
test('preparing a QR rejects an existing claim under the order lock before any mutation or token access', async () => {
  const f = fixture();
  f.db.$queryRaw.mockResolvedValueOnce([{ orderId: ID }]);
  await expect(prepareOwnDelivery(f.db, 'owner', ID)).rejects.toMatchObject({ code: 'CLAIM_CONFLICT' });
  expect(f.db.$executeRawUnsafe).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', `own-delivery:${ID}`);
  expect(f.db.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(f.db.$queryRaw.mock.invocationCallOrder[0]);
  expect(f.db.$queryRaw.mock.calls[0][0].join('?')).toContain('FROM "QrDeliveryClaim"');
  expect(f.db.$queryRaw.mock.calls[0][1]).toBe(ID);
  expect(f.db.order.updateMany).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.findUnique).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.create).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.delete).not.toHaveBeenCalled();
  expect(f.history).toHaveLength(0);
});
test('preparing a QR fails closed when claim lookup fails', async () => {
  const f = fixture();
  f.db.$queryRaw.mockRejectedValueOnce(new Error('claim lookup failed'));
  await expect(prepareOwnDelivery(f.db, 'owner', ID)).rejects.toThrow('claim lookup failed');
  expect(f.db.order.updateMany).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.findUnique).not.toHaveBeenCalled();
});
test('a concurrent status/version change cannot create delivery history', async () => {
  const f = fixture(); f.db.order.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'start')).rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(f.history).toHaveLength(0); expect(f.order().status).toBe('READY');
});
test('claimed action checks ownership under the shared lock before mutation, including no-ops', async () => {
  const f = fixture('IN_TRANSIT');
  const claimVersion = '00000000-0000-4000-8000-000000000001';
  f.db.$queryRaw = jest.fn(async () => []);
  await expect(claimedOwnDeliveryAction(f.db, 'other', TOKEN, 'start', { claimVersion })).rejects.toMatchObject({ code: 'CLAIM_UNAVAILABLE' });
  expect(f.db.order.updateMany).not.toHaveBeenCalled();
  expect(f.db.$executeRawUnsafe).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock(hashtext($1))', `own-delivery:${ID}`);
  expect(f.db.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(f.db.$queryRaw.mock.invocationCallOrder[0]);
  f.db.$queryRaw.mockResolvedValueOnce([{ orderId: ID, claimVersion }]);
  expect((await claimedOwnDeliveryAction(f.db, 'owner-driver', TOKEN, 'start', { claimVersion })).changed).toBe(false);
});

test('claimed action rechecks token after waiting for the lock', async () => {
  const f = fixture();
  f.db.$queryRaw = jest.fn();
  f.db.$executeRawUnsafe.mockImplementationOnce(async () => { f.setToken(null); return 1; });
  await expect(claimedOwnDeliveryAction(f.db, 'driver', TOKEN, 'start', { claimVersion: '00000000-0000-4000-8000-000000000001' })).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
  expect(f.db.$queryRaw).not.toHaveBeenCalled();
  expect(f.db.order.updateMany).not.toHaveBeenCalled();
});
test('start, location, arrival, CASH delivery: transactional and revoked after delivery', async () => {
  const f = fixture();
  expect((await unclaimedOwnDeliveryAction(f.db, TOKEN, 'start')).order.status).toBe('IN_TRANSIT');
  expect((await unclaimedOwnDeliveryAction(f.db, TOKEN, 'start')).changed).toBe(false);
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { cashReceived: true })).rejects.toMatchObject({ code: 'ARRIVAL_REQUIRED' });
  await unclaimedOwnDeliveryAction(f.db, TOKEN, 'location', { coords: [19.433, -99.134] });
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'location', { coords: [100, 0] })).rejects.toMatchObject({ code: 'INVALID_COORDINATES' });
  await unclaimedOwnDeliveryAction(f.db, TOKEN, 'arrive');
  expect((await unclaimedOwnDeliveryAction(f.db, TOKEN, 'arrive')).changed).toBe(false);
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver')).rejects.toMatchObject({ code: 'CASH_CONFIRMATION_REQUIRED' });
  const delivered = await unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { cashReceived: true });
  expect(delivered.order.status).toBe('DELIVERED'); expect(delivered.order.paymentStatus).toBe('COMPLETED');
  expect(delivered.order.totalAmount).toBe(163);
  expect(f.history.map(h => h.status)).toEqual(['IN_TRANSIT', 'IN_TRANSIT', 'DELIVERED']);
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { cashReceived: true })).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });
});
test('card delivery requires the customer PIN and never collects cash', async () => {
  const f = fixture('IN_TRANSIT');
  f.setOrder({ paymentMethod: 'CREDIT_CARD', paymentStatus: 'COMPLETED', deliveryPin: '0042', driverArrivedAtCustomer: new Date() });
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver')).rejects.toMatchObject({ code: 'INVALID_PIN' });
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { pin: '9999' })).rejects.toMatchObject({ code: 'INVALID_PIN' });
  expect(f.order().status).toBe('IN_TRANSIT');
  const delivered = await unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { pin: '0042' });
  expect(delivered.order.status).toBe('DELIVERED');
  expect(delivered.order.paymentStatus).toBe('COMPLETED');
  expect(delivered.order.cashPaymentConfirmedAt).toBeUndefined();
});
test('failed history write rolls back order and token, preventing partial delivery', async () => {
  const f = fixture('IN_TRANSIT'); f.setOrder({ driverArrivedAtCustomer: new Date() });
  f.db.orderTracking.create.mockRejectedValueOnce(new Error('simulated failure'));
  await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'deliver', { cashReceived: true })).rejects.toThrow('simulated failure');
  expect(f.order().status).toBe('IN_TRANSIT');expect(await resolveOwnTicket(f.db, TOKEN)).toBeTruthy();
});
test('closed/expired/wrong-mode tickets are refused without writes', async () => {
  const f = fixture('DELIVERED');
  await expect(resolveOwnTicket(f.db, TOKEN)).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
  f.setOrder({ status: 'READY', fulfillmentType: 'PICKUP' });
  await expect(resolveOwnTicket(f.db, TOKEN)).rejects.toMatchObject({ code: 'INVALID_DELIVERY_MODE' });
  expect(f.db.order.updateMany).not.toHaveBeenCalled();
});

test.each(['PENDING', 'CONFIRMED', 'PREPARING', 'DELIVERED', 'CANCELLED'])(
  'ticket rejects order in %s state without mutations',
  async status => {
    const f = fixture(status);
    await expect(resolveOwnTicket(f.db, TOKEN)).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
    await expect(unclaimedOwnDeliveryAction(f.db, TOKEN, 'start')).rejects.toMatchObject({ code: 'INVALID_ORDER_STATE' });
    expect(f.db.order.updateMany).not.toHaveBeenCalled();
    expect(f.db.orderTracking.create).not.toHaveBeenCalled();
    expect(f.db.deliveryToken.delete).not.toHaveBeenCalled();
  },
);

test.each([{ driverId: 'driver' }, { supportRestaurantId: 'support' }])(
  'assigned orders cannot use the unassigned QR flow: %p',
  async assignment => {
    const f = fixture('READY'); f.setOrder(assignment);
    await expect(prepareOwnDelivery(f.db, 'owner', ID)).rejects.toMatchObject({ code: 'INVALID_DELIVERY_MODE' });
    await expect(resolveOwnTicket(f.db, TOKEN)).rejects.toMatchObject({ code: 'INVALID_DELIVERY_MODE' });
    expect(f.db.order.update).not.toHaveBeenCalled();
    expect(f.db.deliveryToken.create).not.toHaveBeenCalled();
    expect(f.history).toHaveLength(0);
  },
);

test('ticket lookup and restaurant completion use the reviewed order select', async () => {
  const f = fixture('IN_TRANSIT');
  await resolveOwnTicket(f.db, TOKEN);
  const lookup = f.db.deliveryToken.findUnique.mock.calls[0][0];
  const projection = lookup.include.order.select;
  expect(lookup.include.order).not.toHaveProperty('include');
  expect(projection.restaurant.select).toMatchObject({ hasOwnDelivery: true, userId: true });
  expect(projection.customer.select.user.select.id).toBe(true);
  expect(projection.customer.select.user.select).not.toHaveProperty('passwordHash');

  await completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, {
    emergency: true, reason: 'Teléfono sin batería', cashReceived: true,
  });
  expect(f.db.order.findFirst.mock.calls[0][0]).toMatchObject({ select: projection });
  expect(f.db.order.findFirst.mock.calls[0][0]).not.toHaveProperty('include');
  expect(f.db.order.findUniqueOrThrow.mock.calls[0][0]).toMatchObject({ select: projection });
  expect(f.db.order.findUniqueOrThrow.mock.calls[0][0]).not.toHaveProperty('include');
  expect(f.db.order.updateMany.mock.calls[0][0].where).toMatchObject({
    id: ID, driverId: null, status: 'IN_TRANSIT', deliveredByRestaurant: true, updatedAt: new Date(1),
  });
});

test('restaurant completion rejects a concurrent change without history or token revocation', async () => {
  const f = fixture('IN_TRANSIT');
  f.db.order.updateMany.mockResolvedValueOnce({ count: 0 });
  await expect(completeUnassignedOwnDeliveryByRestaurant(f.db, 'owner', ID, {
    emergency: true, reason: 'Teléfono sin batería', cashReceived: true,
  })).rejects.toMatchObject({ code: 'ORDER_STATE_CHANGED' });
  expect(f.db.orderTracking.create).not.toHaveBeenCalled();
  expect(f.db.deliveryToken.deleteMany).not.toHaveBeenCalled();
});
