/** Opt-in: disposable empty migrated PostgreSQL and dedicated Redis on loopback.
 * Run alone with jest.qr-postgres.config.cjs and an explicit --testMatch.
 * Interlock and notifications are mocked; buildApp and its boundary are real.
 */
import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { hashToken } from '../utils/crypto';
import { buildApp } from '../app';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { prisma } from '../config/database';
import { getRedis } from '../config/redis';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';

jest.mock('../config/database', () => {
  const { PrismaClient: Client } = jest.requireActual('@prisma/client');
  const value = process.env.QR_CLAIM_TEST_DATABASE_URL || '';
  const url = new URL(value);
  if (process.env.QR_CLAIM_TEST_ENABLE !== '1' || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' || !url.port || url.username !== 'qr_claim_test' ||
      url.pathname !== '/qr_claim_test' || url.search) throw new Error('Refusing non-dedicated test database');
  const { businessQueryArgs } = jest.requireActual('../config/single-restaurant');
  const raw = new Client({ datasources: { db: { url: value } } });
  const scoped = raw.$extends({ query: { $allModels: { $allOperations({ model, operation, args, query }: any) {
    return query(businessQueryArgs(model, operation, args));
  } } } });
  return { prisma: scoped, fixturePrisma: raw };
});
jest.mock('../config/redis', () => {
  const Redis = jest.requireActual('ioredis').default;
  const value = process.env.QR_AUTH_TEST_REDIS_URL || '';
  const url = new URL(value);
  if (process.env.QR_CLAIM_TEST_ENABLE !== '1' || url.protocol !== 'redis:' ||
      url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname !== '/15' || url.search)
    throw new Error('Refusing non-dedicated test Redis');
  const client = new Redis(value, { lazyConnect: true, maxRetriesPerRequest: 1 });
  return { getRedis: () => client };
});
jest.mock('./driver-delivery-account.interlock', () => ({ accountDeliverySecurityInterlockSatisfied: () => true }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn().mockResolvedValue(undefined) }));

const db = (jest.requireMock('../config/database') as { fixturePrisma: PrismaClient }).fixturePrisma;
const base = '/wingslab/driver/delivery';
const token = 'a'.repeat(43);
const token2 = 'b'.repeat(43);
const headers = (authorization: string) => ({ authorization });
let app: FastifyInstance;
let auth: string;
let other: string;

describe('isolated PostgreSQL QR account HTTP integration', () => {
  beforeAll(async () => {
    if (await getRedis().dbsize() !== 0) throw new Error('Refusing nonempty test Redis database');
    const identity = await db.$queryRaw<Array<{ database: string; username: string; users: bigint; restaurants: bigint; orders: bigint }>>`
      SELECT current_database() database, current_user username,
      (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Restaurant") restaurants,
      (SELECT count(*) FROM "Order") orders`;
    if (identity[0].database !== 'qr_claim_test' || identity[0].username !== 'qr_claim_test' ||
        identity[0].users !== 0n || identity[0].restaurants !== 0n || identity[0].orders !== 0n)
      throw new Error('Refusing nonempty or unexpected database');
    // Exercise the actual migration ledger, not invented readiness records.
    const migrations = await db.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        AND migration_name IN ('20261202000000_qr_delivery_claim',
          '20261205000000_delivery_confirmation_audit', '20261207000000_qr_claim_version')`;
    if (migrations.length !== 3) throw new Error('Required real migrations are not applied');
    const hash = await bcrypt.hash('synthetic-test-password', 10);
    const user = (id: string, role: 'RESTAURANT' | 'CUSTOMER' | 'DRIVER') =>
      ({ id, email: `${id}@example.invalid`, password: hash, phone: id === 'driver1' ? '5550000001' : id === 'driver2' ? '5550000002' : id, name: 'Synthetic', role, region: 'test' });
    await db.user.createMany({ data: [user('owner', 'RESTAURANT'), user('customer', 'CUSTOMER'), user('driver1', 'DRIVER'), user('driver2', 'DRIVER')] });
    await db.restaurant.create({ data: { id: RESTAURANT_ID, userId: 'owner', name: 'Synthetic',
      description: 'Test', address: 'Test', latitude: 0, longitude: 0, region: 'test',
      contactPhone: 'test', email: 'test@example.invalid', hasOwnDelivery: true } });
    await db.customer.create({ data: { id: 'customer-id', userId: 'customer' } });
    await db.driver.createMany({ data: ['driver1', 'driver2'].map(userId => ({
      id: `${userId}-id`, userId, restaurantId: RESTAURANT_ID, region: 'test', status: 'ACTIVE' as const,
    })) });
    for (const [id, paymentMethod, t] of [['cash', 'CASH', token], ['card', 'CREDIT_CARD', token2]] as const) {
      await db.order.create({ data: { id, orderReference: id, restaurantId: RESTAURANT_ID, customerId: 'customer-id',
        subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod,
        estimatedDeliveryTime: new Date(), status: 'READY', fulfillmentType: 'DELIVERY',
        deliveredByRestaurant: true, deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012' } });
      await db.deliveryToken.create({ data: { orderId: id, token: hashToken(t), expiresAt: new Date(Date.now() + 3600000) } });
    }
    Object.assign(process.env, { WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1', WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1', WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1' });
    app = await buildApp({ enableSocketIO: false, enableJobs: false, enableRateLimit: true, jobs: {} });
    const login = async (phone: string, password: string) => app.inject({
      method: 'POST', url: '/auth/wingslab-driver/login', payload: { phone, password },
    });
    const redisEval = jest.spyOn(getRedis(), 'eval').mockRejectedValueOnce(new Error('synthetic Redis failure'));
    expect((await login('5550000001', 'synthetic-test-password')).statusCode).toBe(503);
    redisEval.mockRestore();
    expect((await login('5550000001', 'incorrect-password')).statusCode).toBe(401);
    const one = await login('5550000001', 'synthetic-test-password');
    const two = await login('5550000002', 'synthetic-test-password');
    expect(one.statusCode).toBe(200);
    expect(two.statusCode).toBe(200);
    auth = `Bearer ${one.json().data.token}`;
    other = `Bearer ${two.json().data.token}`;
    expect((await app.inject({ method: 'GET', url: '/auth/wingslab-driver/me', headers: headers(auth) })).statusCode).toBe(200);
    const keys = await getRedis().keys('wingslab:driver-login:*');
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(await getRedis().ttl(keys[0])).toBeGreaterThan(0);
  });
  afterAll(async () => { await app?.close(); await db.$disconnect(); await getRedis().quit(); });
  const req = (method: 'GET' | 'POST', url: string, authorization = auth, payload?: object) =>
    app.inject({ method, url, headers: headers(authorization), payload });

  it('authenticates and protects the complete cash and PIN delivery flow', async () => {
    expect((await req('GET', `${base}/orders`, 'Bearer invalid')).statusCode).toBe(401);
    expect((await req('GET', '/wingslab/restaurant/drivers', auth)).statusCode).toBe(403);
    expect((await req('POST', `${base}/claim`, auth, { token, restaurantId: 'foreign' })).statusCode).toBe(403);
    expect((await req('GET', `/public/delivery-ticket/${token}`, '')).statusCode).toBe(200);
    expect((await req('POST', `${base}/claim`, auth, { token })).json().data).toEqual({ orderId: 'cash' });
    expect((await req('POST', `${base}/claim`, auth, { token })).statusCode).toBe(200);
    expect((await req('POST', `${base}/claim`, other, { token })).statusCode).toBe(409);
    expect((await req('GET', `/public/delivery-ticket/${token}`, '')).statusCode).toBe(404);
    expect((await req('POST', `/public/delivery-ticket/${token}/llegue-restaurante`, '', {})).statusCode).toBe(404);
    const listedOrders = await req('GET', `${base}/orders`);
    expect(listedOrders.statusCode).toBe(200);
    expect(listedOrders.json().data).toEqual([{ id: 'cash', claimVersion: expect.any(String) }]);
    expect(listedOrders.json().data[0].claimVersion).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const detail = await req('GET', `${base}/orders/cash`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).not.toMatch(/deliveryPin|handoverPin|pickupPin|1234|5678|9012/);
    expect((await req('GET', `${base}/orders/cash`, other)).statusCode).toBe(404);
    const observedClaimVersion = listedOrders.json().data[0].claimVersion;
    expect((await req('POST', `${base}/orders/cash/start`, other, { claimVersion: observedClaimVersion })).statusCode).toBe(404);
    const cashAction = (name: string, payload: object = {}) =>
      req('POST', `${base}/orders/cash/${name}`, auth, { claimVersion: observedClaimVersion, ...payload });
    expect((await cashAction('deliver', { cashReceived: true })).statusCode).toBe(409);
    expect((await cashAction('start')).statusCode).toBe(200);
    expect((await cashAction('location', { coords: [91, 1] })).statusCode).toBe(400);
    expect((await cashAction('location', { coords: [19.1, -99.1] })).statusCode).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: 'cash' } })).lastDriverLatitude).toBe(19.1);
    expect((await cashAction('deliver', { cashReceived: true })).statusCode).toBe(409);
    expect((await cashAction('arrive')).statusCode).toBe(200);
    expect((await cashAction('deliver')).statusCode).toBe(400);
    expect((await cashAction('deliver', { cashReceived: true })).statusCode).toBe(200);
    expect(await db.$queryRaw`SELECT "actorUserId", "actorType"::text FROM "DeliveryConfirmationAudit" WHERE "orderId" = 'cash'`).toMatchObject([
      { actorUserId: 'driver1', actorType: 'AUTHENTICATED_DRIVER' }]);
    expect((await db.order.findUniqueOrThrow({ where: { id: 'cash' } })).paymentStatus).toBe('COMPLETED');
    expect(await db.deliveryToken.count({ where: { orderId: 'cash' } })).toBe(0);
    expect((await cashAction('deliver', { cashReceived: true })).statusCode).not.toBe(200);
    expect(await db.$queryRaw`SELECT "orderId" FROM "DeliveryConfirmationAudit" WHERE "orderId" = 'cash'`).toHaveLength(1);
    expect((await req('POST', `${base}/claim`, auth, { token: token2 })).statusCode).toBe(200);
    const cardOrders = (await req('GET', `${base}/orders`)).json().data as Array<{ id: string; claimVersion: string }>;
    const cardClaimVersion = cardOrders.find(order => order.id === 'card')?.claimVersion;
    expect(cardClaimVersion).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const cardAction = (name: string, payload: object = {}) =>
      req('POST', `${base}/orders/card/${name}`, auth, { claimVersion: cardClaimVersion, ...payload });
    expect((await cardAction('start')).statusCode).toBe(200);
    expect((await cardAction('arrive')).statusCode).toBe(200);
    expect((await cardAction('deliver', { pin: '0000' })).statusCode).toBe(400);
    expect(await db.$queryRaw`SELECT "orderId" FROM "DeliveryConfirmationAudit" WHERE "orderId" = 'card'`).toHaveLength(0);
    expect((await cardAction('deliver', { pin: '1234' })).statusCode).toBe(200);
    expect(await db.$queryRaw`SELECT "orderId" FROM "DeliveryConfirmationAudit" WHERE "orderId" = 'card' AND "actorUserId" = 'driver1'`).toHaveLength(1);
    expect(jest.mocked(emitNotification)).toHaveBeenCalled();
    expect(jest.mocked(sendPushNotification)).toHaveBeenCalledTimes(2);
    await db.driver.update({ where: { id: 'driver1-id' }, data: { status: 'INACTIVE' } });
    expect((await req('GET', `${base}/orders`)).statusCode).toBe(403);
    expect((await req('GET', '/auth/wingslab-driver/me')).statusCode).toBe(401);
  });
});
