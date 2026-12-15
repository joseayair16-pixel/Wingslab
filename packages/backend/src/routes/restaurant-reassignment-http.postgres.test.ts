/** Only run using the disposable-container harness. Fastify inject exercises
 * the full HTTP stack without opening a listening socket. */
import { PrismaClient } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { createAccountSession } from '../services/account-session.service';
import { createDriverAccountSession } from '../services/driver-account-session.service';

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
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({
  sendPushNotification: jest.fn().mockResolvedValue(undefined),
}));

const db = (jest.requireMock('../config/database') as { fixturePrisma: PrismaClient }).fixturePrisma;
const capability = '/wingslab/restaurant/delivery/reassignment-capability';
const base = '/wingslab/restaurant/delivery/orders/order';
let app: FastifyInstance;
let owner: string;
let driver: string;
let newDriver: string;

async function start(flag: boolean) {
  Object.assign(process.env, {
    WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1', WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1',
    WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1', WINGSLAB_DRIVER_DELIVERY_LAB: '1',
    WINGSLAB_ENVIRONMENT: 'local', WINGSLAB_PROFILE: 'container',
    WINGSLAB_RUNTIME_AUTHORIZED: 'reviewed-phase-2b', WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB: flag ? '1' : '0',
    WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB: flag ? '1' : '0', WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED: flag ? '1' : '0',
    DATABASE_ENCRYPTION_KEY: 'synthetic-disposable-http-test-key',
    NEXT_PUBLIC_CUSTOMER_URL: 'http://127.0.0.1:3103',
  });
  app = await buildApp({ enableSocketIO: false, enableJobs: false, enableRateLimit: false, jobs: {} });
  const ownerSession = await createAccountSession('owner', 'synthetic');
  owner = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT', sid: ownerSession.id })}`;
  const session1 = await createDriverAccountSession('driver1', 'synthetic');
  const session2 = await createDriverAccountSession('driver2', 'synthetic');
  if (!session1 || !session2) throw new Error('Could not create synthetic driver sessions');
  driver = `Bearer ${app.jwt.sign({ sub: 'driver1', role: 'DRIVER', scope: 'wingslab-driver-account', sid: session1.id })}`;
  newDriver = `Bearer ${app.jwt.sign({ sub: 'driver2', role: 'DRIVER', scope: 'wingslab-driver-account', sid: session2.id })}`;
}
const req = (method: 'GET' | 'POST', url: string, authorization = owner, payload?: object) =>
  app.inject({ method, url, headers: { authorization }, payload });

beforeAll(async () => {
  const identity = await db.$queryRaw<Array<{ database: string; username: string; users: bigint; restaurants: bigint; orders: bigint }>>`
    SELECT current_database() database, current_user username, (SELECT count(*) FROM "User") users,
      (SELECT count(*) FROM "Restaurant") restaurants, (SELECT count(*) FROM "Order") orders`;
  if (identity[0].database !== 'qr_claim_test' || identity[0].username !== 'qr_claim_test' ||
      identity[0].users !== 0n || identity[0].restaurants !== 0n || identity[0].orders !== 0n)
    throw new Error('Refusing nonempty or unexpected database');
  const user = (id: string, role: 'RESTAURANT' | 'CUSTOMER' | 'DRIVER') => ({
    id, email: `${id}@example.invalid`, password: 'synthetic', phone: id, name: 'Synthetic', role, region: 'test',
  });
  await db.user.createMany({ data: [user('owner', 'RESTAURANT'), user('customer', 'CUSTOMER'), user('driver1', 'DRIVER'), user('driver2', 'DRIVER')] });
  await db.restaurant.create({ data: { id: RESTAURANT_ID, userId: 'owner', name: 'Synthetic', description: 'Test',
    address: 'Test', latitude: 0, longitude: 0, region: 'test', contactPhone: 'test', email: 'test@example.invalid', hasOwnDelivery: true } });
  await db.customer.create({ data: { id: 'customer-id', userId: 'customer' } });
  await db.driver.createMany({ data: ['driver1', 'driver2'].map(userId => ({
    id: `${userId}-id`, userId, restaurantId: RESTAURANT_ID, region: 'test', status: 'ACTIVE' as const,
  })) });
  await db.order.create({ data: { id: 'order', orderReference: 'synthetic-order', restaurantId: RESTAURANT_ID,
    customerId: 'customer-id', subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod: 'CASH',
    estimatedDeliveryTime: new Date(), status: 'READY', fulfillmentType: 'DELIVERY', deliveredByRestaurant: true } });
  await db.order.create({ data: { id: 'order2', orderReference: 'synthetic-order2', restaurantId: RESTAURANT_ID,
    customerId: 'customer-id', subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod: 'CASH',
    estimatedDeliveryTime: new Date(), status: 'PREPARING', fulfillmentType: 'DELIVERY', deliveredByRestaurant: true } });
  await db.order.create({ data: { id: 'order3', orderReference: 'synthetic-order3', restaurantId: RESTAURANT_ID,
    customerId: 'customer-id', subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0, paymentMethod: 'CASH',
    estimatedDeliveryTime: new Date(), status: 'READY', fulfillmentType: 'DELIVERY', deliveredByRestaurant: true } });
});
afterAll(async () => { await app?.close(); await db.$disconnect(); });

test('closed flag and real interlock keep capability false and mutation unavailable', async () => {
  await start(false);
  expect((await req('GET', capability)).json().data).toEqual({ enabled: false });
  expect((await req('GET', '/wingslab/restaurant/delivery/release-capability')).json().data).toEqual({ enabled: false });
  expect((await req('GET', '/wingslab/driver/delivery/release-capability', driver)).json().data).toEqual({ enabled: false });
  expect((await req('POST', `${base}/release`, owner, {})).statusCode).toBe(404);
  expect((await req('POST', `${base}/reassign`, owner, { driverId: 'driver2-id', expectedVersion: '00000000-0000-4000-8000-000000000001' })).statusCode).toBe(404);
  await app.close();
});

test('released order remains account-only through QR renewal and HTTP claim', async () => {
  await start(true);
  const renewPath = '/restaurant-panel/pedidos/order3/delivery-token/renew';
  const first = await req('POST', renewPath, owner, {});
  expect(first.statusCode).toBe(200);
  const oldToken = first.json().data.token;
  expect((await req('POST', '/wingslab/driver/delivery/claim', driver, { token: oldToken })).statusCode).toBe(200);
  const oldDetail = await req('GET', '/wingslab/driver/delivery/orders/order3', driver);
  expect(oldDetail.statusCode).toBe(200);
  const version = oldDetail.json().data.claimVersion;
  const releasePath = '/wingslab/restaurant/delivery/orders/order3/release';
  expect((await req('GET', '/wingslab/restaurant/delivery/release-capability')).json().data).toEqual({ enabled: true });
  expect((await req('GET', '/wingslab/driver/delivery/release-capability', driver)).json().data).toEqual({ enabled: true });
  expect((await req('POST', releasePath, owner, { expectedVersion: version, extra: true })).statusCode).toBe(400);
  expect((await req('POST', '/wingslab/driver/delivery/orders/order3/release', newDriver, { expectedVersion: version })).statusCode).toBe(409);
  expect((await req('POST', releasePath, owner, { expectedVersion: '00000000-0000-4000-8000-000000000001' })).statusCode).toBe(409);
  expect((await req('POST', releasePath, owner, { expectedVersion: version })).statusCode).toBe(200);
  expect((await req('POST', releasePath, owner, { expectedVersion: version })).statusCode).toBe(409);
  expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryReleaseAudit" WHERE "orderId" = 'order3'`).toHaveLength(1);
  expect((await req('GET', `/public/delivery-ticket/${oldToken}`, '')).statusCode).toBe(404);
  const renewed = await req('POST', renewPath, owner, {});
  expect(renewed.statusCode).toBe(200);
  const token = renewed.json().data.token;
  expect(token).not.toBe(oldToken);
  expect((await req('GET', `/public/delivery-ticket/${token}`, '')).statusCode).toBe(404);
  for (const action of ['llegue-restaurante', 'llegue', 'ubicacion', 'entregar']) {
    expect((await req('POST', `/public/delivery-ticket/${token}/${action}`, '', {})).statusCode).toBe(404);
  }
  const available = await req('GET', '/wingslab/driver/delivery/available', newDriver);
  expect(available.json().data.some((row: any) => row.id === 'order3')).toBe(true);
  expect((await req('POST', '/wingslab/driver/delivery/claim', '', { token })).statusCode).toBe(401);
  expect((await req('POST', '/wingslab/driver/delivery/claim', newDriver, { token })).statusCode).toBe(200);
  const newDetail = await req('GET', '/wingslab/driver/delivery/orders/order3', newDriver);
  expect(newDetail.statusCode).toBe(200);
  expect((await req('POST', '/wingslab/driver/delivery/orders/order3/release', newDriver,
    { expectedVersion: newDetail.json().data.claimVersion })).statusCode).toBe(200);
  expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryReleaseAudit" WHERE "orderId" = 'order3'`).toHaveLength(2);
  expect(await db.$queryRaw<any[]>`SELECT 1 FROM "DeliveryAccountOnlyBarrier" WHERE "orderId" = 'order3'`).toHaveLength(1);
  await app.close();
});

test('complete HTTP reassignment, readiness, authorization, audit and transit protection', async () => {
  await start(true);
  expect((await req('GET', capability, '')).statusCode).toBe(401);
  expect((await req('GET', capability, driver)).statusCode).toBe(403);
  const cap = await req('GET', capability);
  expect(cap.statusCode).toBe(200);
  expect(cap.headers['cache-control']).toBe('no-store');
  expect(cap.json().data).toEqual({ enabled: true });
  const missingSession = `Bearer ${app.jwt.sign({ sub: 'driver1', role: 'DRIVER', scope: 'wingslab-driver-account' })}`;
  expect((await req('GET', '/wingslab/driver/delivery/available', missingSession)).statusCode).toBe(401);
  expect((await req('GET', '/wingslab/driver/delivery/available', 'Bearer invalid.jwt.token')).statusCode).toBe(401);
  expect((await req('GET', '/wingslab/driver/delivery/available', driver)).statusCode).toBe(200);
  expect((await req('POST', '/wingslab/driver/delivery/orders/order/claim', driver, {})).statusCode).toBe(200);
  expect((await req('POST', '/wingslab/restaurant/delivery/orders/order2/assign', owner, { driverId: 'driver1-id' })).statusCode).toBe(200);
  const list = await req('GET', '/wingslab/restaurant/delivery/assignments');
  expect(list.statusCode).toBe(200);
  const claim = list.json().data.find((item: any) => item.orderId === 'order');
  expect(claim.driverId).toBe('driver1-id');
  const driverList = await req('GET', '/wingslab/driver/delivery/orders', driver);
  expect(driverList.json().data).toEqual(expect.arrayContaining([{ id: 'order', claimVersion: claim.claimVersion }]));
  const driverDetail = await req('GET', '/wingslab/driver/delivery/orders/order', driver);
  expect(driverDetail.json().data.claimVersion).toBe(claim.claimVersion);
  for (const action of ['start', 'arrive', 'location', 'deliver']) {
    const path = `/wingslab/driver/delivery/orders/order/${action}`;
    const missing = await req('POST', path, driver, {});
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('CLAIM_VERSION_REQUIRED');
    const stale = await req('POST', path, driver, { claimVersion: '00000000-0000-4000-8000-000000000001' });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('CLAIM_CHANGED');
  }
  expect((await db.order.findUniqueOrThrow({ where: { id: 'order' } })).status).toBe('READY');
  const payload = { driverId: 'driver2-id', expectedVersion: claim.claimVersion };
  expect((await req('POST', `${base}/reassign`, driver, payload)).statusCode).toBe(403);
  expect((await req('POST', `${base}/reassign`, owner, { ...payload, nested: { driverId: 'driver2-id' } })).statusCode).toBe(403);
  const changed = await req('POST', `${base}/reassign`, owner, payload);
  expect(changed.statusCode).toBe(200);
  expect(changed.json().data.claimVersion).not.toBe(claim.claimVersion);
  expect((await req('POST', `${base}/reassign`, owner, payload)).statusCode).toBe(409);
  expect((await req('GET', '/wingslab/driver/delivery/orders/order', driver)).statusCode).toBe(404);
  const newDetail = await req('GET', '/wingslab/driver/delivery/orders/order', newDriver);
  expect(newDetail.statusCode).toBe(200);
  expect(newDetail.json().data.claimVersion).toBe(changed.json().data.claimVersion);
  const audits = await db.$queryRaw<any[]>`SELECT "actorUserId", "oldDriverId", "newDriverId", "oldVersion", "newVersion" FROM "DeliveryReassignmentAudit"`;
  expect(audits).toEqual([{ actorUserId: 'owner', oldDriverId: 'driver1-id', newDriverId: 'driver2-id',
    oldVersion: claim.claimVersion, newVersion: changed.json().data.claimVersion }]);
  await db.order.update({ where: { id: 'order' }, data: { status: 'IN_TRANSIT' } });
  expect((await req('POST', `${base}/reassign`, owner, { driverId: 'driver1-id', expectedVersion: changed.json().data.claimVersion })).statusCode).toBe(409);
  const transitVersion = changed.json().data.claimVersion;
  expect((await req('POST', `${base}/release`, owner, { expectedVersion: transitVersion })).statusCode).toBe(409);
  expect((await req('POST', '/wingslab/driver/delivery/orders/order/release', newDriver, { expectedVersion: transitVersion })).statusCode).toBe(409);
  expect((await db.order.findUniqueOrThrow({ where: { id: 'order' } })).status).toBe('IN_TRANSIT');
  expect((await req('GET', '/wingslab/driver/delivery/orders/order', newDriver)).json().data.claimVersion).toBe(transitVersion);
  const releaseMigration = '20261213000000_delivery_release_audit';
  await db.$executeRaw`UPDATE "_prisma_migrations" SET "finished_at" = NULL WHERE "migration_name" = ${releaseMigration}`;
  expect((await req('GET', '/wingslab/restaurant/delivery/release-capability')).json().data).toEqual({ enabled: false });
  expect((await req('GET', '/wingslab/driver/delivery/release-capability', newDriver)).json().data).toEqual({ enabled: false });
  expect((await req('POST', `${base}/release`, owner, { expectedVersion: changed.json().data.claimVersion })).statusCode).toBe(503);
  expect((await req('POST', '/wingslab/driver/delivery/orders/order/release', newDriver,
    { expectedVersion: changed.json().data.claimVersion })).statusCode).toBe(503);
  const migration = '20261209000000_qr_reassignment_audit';
  await db.$executeRaw`UPDATE "_prisma_migrations" SET "finished_at" = NULL WHERE "migration_name" = ${migration}`;
  expect((await req('GET', capability)).json().data).toEqual({ enabled: false });
  expect((await req('POST', `${base}/reassign`, owner, payload)).statusCode).toBe(503);
});
