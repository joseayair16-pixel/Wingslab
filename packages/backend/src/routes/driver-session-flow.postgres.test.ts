/** Opt-in only: pre-migrated empty PostgreSQL in a dedicated disposable container. */
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { hashToken } from '../utils/crypto';
import { ensureDriverSession, getDriverProfile, loginDriver, logoutDriver, readDriverSession } from '../../../web-customer/src/lib/driver-session';

jest.mock('@sadel/shared', () => ({
  ...jest.requireActual('@sadel/shared'),
  getWingslabApiUrl: () => 'https://api.example.invalid/api',
}));
jest.mock('../config/database', () => {
  const { PrismaClient: Client } = jest.requireActual('@prisma/client');
  const url = new URL(process.env.DRIVER_HTTP_TEST_DATABASE_URL || '');
  if (process.env.DRIVER_HTTP_TEST_ENABLE !== '1' || url.protocol !== 'postgresql:' ||
      url.hostname !== '127.0.0.1' || !url.port || url.username !== 'driver_http_test' ||
      url.password || url.pathname !== '/driver_http_test' || url.search) {
    throw new Error('Refusing non-dedicated HTTP test database');
  }
  const raw = new Client({ datasources: { db: { url: url.toString() } } });
  const { businessQueryArgs } = jest.requireActual('../config/single-restaurant');
  const scoped = raw.$extends({ query: { $allModels: { $allOperations({ model, operation, args, query }: any) {
    return query(businessQueryArgs(model, operation, args));
  } } } });
  return { prisma: scoped, fixturePrisma: raw };
});
jest.mock('../config/redis', () => ({ getRedis: () => ({ eval: async () => 1 }) }));
jest.mock('./driver-delivery-account.interlock', () => ({ accountDeliverySecurityInterlockSatisfied: () => true }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn(), setupSocketIO: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));

const db = (jest.requireMock('../config/database') as { fixturePrisma: PrismaClient }).fixturePrisma;
const password = 'synthetic-password';
const qr = 'A'.repeat(43);
let app: FastifyInstance;
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe('driver session flow: real HTTP handlers and isolated migrated PostgreSQL', () => {
  beforeAll(async () => {
    const [identity] = await db.$queryRaw<Array<{ db: string; username: string; users: bigint; orders: bigint }>>`
      SELECT current_database() db, current_user username,
        (SELECT count(*) FROM "User") users, (SELECT count(*) FROM "Order") orders`;
    if (identity.db !== 'driver_http_test' || identity.username !== 'driver_http_test' || identity.users !== 0n || identity.orders !== 0n) {
      throw new Error('Refusing nonempty or unexpected test database');
    }
    const migrations = await db.$queryRaw<Array<{ migration_name: string }>>`
      SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL
        AND "migration_name" IN ('20261202000000_qr_delivery_claim', '20261205000000_delivery_confirmation_audit',
          '20261207000000_qr_claim_version', '20261210000000_driver_account_sessions',
          '20261211000000_driver_session_token_history')`;
    if (migrations.length !== 5) throw new Error('Required migrations are not applied');
    const hash = await bcrypt.hash(password, 4);
    const user = (id: string, role: 'RESTAURANT' | 'CUSTOMER' | 'DRIVER', phone: string) =>
      ({ id, email: `${id}@example.invalid`, password: hash, phone, name: 'Synthetic', role, region: 'test' });
    await db.user.createMany({ data: [user('owner', 'RESTAURANT', 'owner'), user('customer', 'CUSTOMER', 'customer'),
      user('driver1', 'DRIVER', '5550000001'), user('driver2', 'DRIVER', '5550000002')] });
    await db.restaurant.create({ data: { id: RESTAURANT_ID, userId: 'owner', name: 'Synthetic', description: 'Synthetic',
      address: 'Synthetic', latitude: 0, longitude: 0, region: 'test', contactPhone: 'test',
      email: 'test@example.invalid', hasOwnDelivery: true } });
    await db.customer.create({ data: { id: 'customer-id', userId: 'customer' } });
    await db.driver.createMany({ data: ['driver1', 'driver2'].map(userId => ({
      id: `${userId}-id`, userId, restaurantId: RESTAURANT_ID, region: 'test', status: 'ACTIVE' as const,
    })) });
    await db.order.create({ data: { id: 'order', orderReference: 'TEST', restaurantId: RESTAURANT_ID,
      customerId: 'customer-id', subtotal: 0, taxAmount: 0, deliveryFee: 0, totalAmount: 0,
      paymentMethod: 'CASH', estimatedDeliveryTime: new Date(), status: 'READY', fulfillmentType: 'DELIVERY',
      deliveredByRestaurant: true, deliveryPin: '1234', handoverPin: '5678', pickupPin: '9012' } });
    await db.deliveryToken.create({ data: { orderId: 'order', token: hashToken(qr), expiresAt: new Date(Date.now() + 3600000) } });
    Object.assign(process.env, { WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1', WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1', WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1' });
    app = await buildApp({ enableSocketIO: false, enableJobs: false, enableRateLimit: false, jobs: {} });
  });
  afterAll(async () => { await app?.close(); await db.$disconnect(); });
  const login = (phone = '5550000001') => app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload: { phone, password } });
  const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/auth/wingslab-driver/refresh', payload: { refreshToken } });
  const logoutRefresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/auth/wingslab-driver/logout', payload: { refreshToken } });
  const me = (token: string) => app.inject({ method: 'GET', url: '/auth/wingslab-driver/me', headers: auth(token) });

  it('logs in, rotates, checks role/scope and claims through the real account endpoint', async () => {
    const response = await login();
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const initial = response.json().data;
    expect(initial.expiresIn).toBe(900);
    expect((await me(initial.token)).statusCode).toBe(200);
    const rotated = await refresh(initial.refreshToken);
    expect(rotated.statusCode).toBe(200);
    expect((await refresh(initial.refreshToken)).statusCode).toBe(401);
    const current = rotated.json().data;
    for (const claims of [
      { sub: 'driver1', role: 'CUSTOMER', scope: 'wingslab-driver-account' },
      { sub: 'driver1', role: 'DRIVER', scope: 'other' },
      { sub: 'driver1', role: 'DRIVER', scope: 'wingslab-driver-account' },
    ]) {
      const token = app.jwt.sign(claims);
      expect([401, 403]).toContain((await app.inject({ method: 'POST', url: '/wingslab/driver/delivery/claim', headers: auth(token), payload: { token: qr } })).statusCode);
    }
    const claim = await app.inject({ method: 'POST', url: '/wingslab/driver/delivery/claim',
      headers: auth(current.token), payload: { token: qr } });
    expect(claim.statusCode).toBe(200);
    expect(claim.json().data).toEqual({ orderId: 'order' });
    expect(claim.body).not.toContain(qr);
    expect((await logoutRefresh(initial.refreshToken)).statusCode).toBe(200);
    expect((await me(current.token)).statusCode).toBe(401);
    expect((await refresh(current.refreshToken)).statusCode).toBe(401);
  });

  it('serializes competing refresh and logout without an authorized successor', async () => {
    for (let i = 0; i < 8; i++) {
      const session = (await login('5550000002')).json().data;
      const [rotated, closed] = await Promise.all([refresh(session.refreshToken), logoutRefresh(session.refreshToken)]);
      expect(closed.statusCode).toBe(200);
      expect([200, 401, 503]).toContain(rotated.statusCode);
      expect((await me(session.token)).statusCode).toBe(401);
      if (rotated.statusCode === 200) {
        expect((await me(rotated.json().data.token)).statusCode).toBe(401);
        expect((await refresh(rotated.json().data.refreshToken)).statusCode).toBe(401);
      }
    }
  });

  it('executes the frontend session client against the actual HTTP handlers', async () => {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; }, clear: () => values.clear(),
      getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); },
      removeItem: key => { values.delete(key); }, key: index => [...values.keys()][index] ?? null,
    };
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let queue: Promise<unknown> = Promise.resolve();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        const next = queue.then(callback, callback); queue = next.catch(() => {}); return next;
      } },
    } });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const endpoint = url.slice(url.indexOf('/auth/wingslab-driver/'));
      const response = await app.inject({
        method: (init?.method || 'GET') as 'GET' | 'POST', url: endpoint,
        headers: init?.headers as Record<string, string>, payload: init?.body as string | undefined,
      });
      return new Response(response.body, { status: response.statusCode, headers: { 'content-type': 'application/json' } });
    });
    try {
      const initial = await loginDriver('5550000001', password, storage);
      expect((await getDriverProfile(initial)).user.name).toBe('Synthetic');
      const refreshed = await ensureDriverSession(storage, initial, true);
      expect(refreshed.refreshToken).not.toBe(initial.refreshToken);
      expect(readDriverSession(storage)).toEqual(refreshed);
      await logoutDriver(storage, initial);
      expect(readDriverSession(storage)).toBeNull();
      expect((await me(refreshed.token)).statusCode).toBe(401);
    } finally {
      fetchMock.mockRestore();
      if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  });

  it('rejects access and refresh after password change or account deactivation', async () => {
    const a = (await login()).json().data;
    await db.user.update({ where: { id: 'driver1' }, data: { password: await bcrypt.hash('changed-password', 4) } });
    expect((await me(a.token)).statusCode).toBe(401);
    expect((await refresh(a.refreshToken)).statusCode).toBe(401);
    const b = (await login('5550000002')).json().data;
    await db.driver.update({ where: { id: 'driver2-id' }, data: { status: 'INACTIVE' } });
    expect((await me(b.token)).statusCode).toBe(401);
    expect((await refresh(b.refreshToken)).statusCode).toBe(401);
  });
});
