import Fastify from 'fastify';
import { registerPublicDeliveryRoutes } from './public-delivery.routes';
import { prisma } from '../config/database';

jest.mock('../config/database', () => ({ prisma: {} }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn(async () => undefined) }));

const token = 'a'.repeat(43);
const url = `/public/delivery-ticket/${token}`;
const db = prisma as any;
let order: any;
let claimed: boolean;

beforeEach(() => {
  claimed = false;
  order = {
    id: 'order', restaurantId: 'restaurant', orderReference: 'R1', dailyCounter: 1,
    status: 'IN_TRANSIT', updatedAt: new Date(1), fulfillmentType: 'DELIVERY',
    driverId: null, supportRestaurantId: null, deliveredByRestaurant: true,
    paymentMethod: 'CASH', paymentStatus: 'PENDING', totalAmount: 25, deliveryFee: 5,
    notes: 'notes', driverArrivedAtCustomer: new Date(2),
    deliveryPin: 'secret-pin', handoverPin: 'secret-handover', pickupPin: 'secret-pickup',
    restaurant: { hasOwnDelivery: true, userId: 'owner', name: 'Store', contactPhone: '111',
      businessType: 'RESTAURANT', address: 'Store address', latitude: 1, longitude: 2 },
    customer: { user: { id: 'customer', name: 'Customer', lastName: 'Name', phone: '222' } },
    address: { street: 'Street', number: '1' }, supportRestaurant: null,
    items: [{ id: 'item', quantity: 1, weightG: null, specialInstructions: null,
      product: { name: 'Food', image: null }, options: [] }],
  };
  const row = () => ({ id: 'token-id', orderId: order.id, expiresAt: new Date(Date.now() + 60000), order: structuredClone(order) });
  db.$executeRawUnsafe = jest.fn(async () => undefined);
  db.$queryRaw = jest.fn(async () => claimed ? [{ orderId: order.id }] : []);
  db.$transaction = jest.fn(async (fn: any) => fn(db));
  db.deliveryToken = { findUnique: jest.fn(async () => row()), findFirst: jest.fn(async () => row()),
    delete: jest.fn(async () => undefined) };
  db.order = {
    updateMany: jest.fn(async ({ data }: any) => { order = { ...order, ...data }; return { count: 1 }; }),
    findUniqueOrThrow: jest.fn(async () => structuredClone(order)),
  };
  db.orderTracking = { create: jest.fn(async () => undefined) };
});
afterEach(() => { delete process.env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION; });

async function appFor(protectedMode: boolean) {
  if (protectedMode) process.env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION = '1';
  else delete process.env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION;
  const app = Fastify();
  await registerPublicDeliveryRoutes(app);
  await app.ready();
  return app;
}

test('GET uses the protected snapshot regardless of flag and excludes all PINs', async () => {
  const legacy = await appFor(false);
  const protectedApp = await appFor(true);
  try {
    const a = await legacy.inject({ method: 'GET', url });
    const b = await protectedApp.inject({ method: 'GET', url });
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect(b.headers['cache-control']).toBe('no-store');
    expect(b.headers['referrer-policy']).toBe('no-referrer');
    expect(b.body).not.toContain('secret-');
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
    expect(db.deliveryToken.findFirst).not.toHaveBeenCalled();
    expect(db.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(db.$queryRaw.mock.invocationCallOrder[0]);
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(db.deliveryToken.findUnique.mock.invocationCallOrder[2]);
  } finally { await legacy.close(); await protectedApp.close(); }
});

test.each(['GET', 'POST'] as const)('claim appearing while %s waits for the lock is rejected', async method => {
  const app = await appFor(true);
  db.$executeRawUnsafe.mockImplementation(async () => { claimed = true; });
  try {
    const response = await app.inject(method === 'GET'
      ? { method, url }
      : { method, url: `${url}/ubicacion`, payload: { coords: [1, 2] } });
    expect(response.statusCode).toBe(404);
    expect(db.order.updateMany).not.toHaveBeenCalled();
    expect(db.deliveryToken.findFirst).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

test.each(['llegue-restaurante', 'llegue', 'ubicacion', 'entregar'])(
  'protected %s and GET reject a claim without writes', async suffix => {
    const app = await appFor(true);
    claimed = true;
    try {
      const get = await app.inject({ method: 'GET', url });
      const post = await app.inject({ method: 'POST', url: `${url}/${suffix}`, payload: { coords: [1, 2], cashReceived: true } });
      expect(get.statusCode).toBe(404);
      expect(post.statusCode).toBe(404);
      expect(get.body + post.body).not.toContain('secret-');
      expect(db.order.updateMany).not.toHaveBeenCalled();
      expect(db.orderTracking.create).not.toHaveBeenCalled();
      expect(db.deliveryToken.findFirst).not.toHaveBeenCalled();
    } finally { await app.close(); }
  },
);

test.each([false, true])('recovery/debt handlers are not registered (protected=%s)', async protectedMode => {
  const app = await appFor(protectedMode);
  try {
    for (const suffix of ['lugar-seguro', 'cliente-no-salio']) {
      const response = await app.inject({ method: 'POST', url: `${url}/${suffix}` });
      expect(response.statusCode).toBe(404);
    }
    expect(db.order.updateMany).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

test.each([false, true])('unclaimed actions remain reachable (protected=%s)', async protectedMode => {
  const app = await appFor(protectedMode);
  try {
    const result = await app.inject({ method: 'POST', url: `${url}/ubicacion`, payload: { coords: [1, 2] } });
    expect(result.statusCode).toBe(200);
    expect(db.order.updateMany).toHaveBeenCalledTimes(1);
    expect(result.body).not.toContain('secret-');
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  } finally { await app.close(); }
});

test.each([false, true])('all four unclaimed actions work without exposing PINs (protected=%s)', async protectedMode => {
  const app = await appFor(protectedMode);
  try {
    for (const suffix of ['llegue-restaurante', 'llegue', 'ubicacion', 'entregar']) {
      const result = await app.inject({ method: 'POST', url: `${url}/${suffix}`, payload: { coords: [1, 2], cashReceived: true } });
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toContain('secret-');
    }
  } finally { await app.close(); }
});

test.each(['llegue-restaurante', 'llegue', 'ubicacion', 'entregar'])(
  'restart with the flag disabled still rejects existing claims on GET and %s', async suffix => {
  const app = await appFor(false);
  claimed = true;
  try {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `${url}/${suffix}`, payload: { coords: [1, 2] } })).statusCode).toBe(404);
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
    expect(db.deliveryToken.findFirst).not.toHaveBeenCalled();
    expect(db.order.updateMany).not.toHaveBeenCalled();
  } finally { await app.close(); }
});

test.each([false, true])('database failure or missing migration fails closed (flag=%s)', async flag => {
  const app = await appFor(flag);
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  db.$queryRaw.mockRejectedValue(new Error('missing table'));
  try {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(500);
    expect((await app.inject({ method: 'POST', url: `${url}/ubicacion`, payload: { coords: [1, 2] } })).statusCode).toBe(500);
    expect(db.order.updateMany).not.toHaveBeenCalled();
    expect(db.deliveryToken.findFirst).not.toHaveBeenCalled();
  } finally { log.mockRestore(); await app.close(); }
});
