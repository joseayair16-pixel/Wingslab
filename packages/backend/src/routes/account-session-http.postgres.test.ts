/**
 * Opt-in only: empty, pre-migrated PostgreSQL in a dedicated disposable container.
 * Ejercita los handlers HTTP reales de login, refresh, logout y perfil.
 */
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { RESTAURANT_ID } from '../config/single-restaurant';

jest.mock('../config/database', () => {
  const { PrismaClient: Client } = jest.requireActual('@prisma/client');
  const url = new URL(process.env.ACCOUNT_HTTP_TEST_DATABASE_URL || '');
  if (process.env.ACCOUNT_HTTP_TEST_ENABLE !== '1' || url.protocol !== 'postgresql:' ||
      url.hostname !== '127.0.0.1' || !url.port || url.username !== 'account_http_test' ||
      url.password || url.pathname !== '/account_http_test' || url.search) {
    throw new Error('Refusing non-dedicated account HTTP test database');
  }
  const raw = new Client({ datasources: { db: { url: url.toString() } } });
  const { businessQueryArgs } = jest.requireActual('../config/single-restaurant');
  const scoped = raw.$extends({ query: { $allModels: { $allOperations({ model, operation, args, query }: any) {
    return query(businessQueryArgs(model, operation, args));
  } } } });
  return { prisma: scoped, fixturePrisma: raw };
});
jest.mock('../config/redis', () => ({
  getRedis: () => ({ eval: async () => 1, ping: async () => 'PONG', duplicate: () => ({ duplicate: () => ({}) }) }),
}));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn(), setupSocketIO: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn(), isVapidConfigured: () => false }));

const db = (jest.requireMock('../config/database') as { fixturePrisma: PrismaClient }).fixturePrisma;
const password = 'synthetic-password';
const customerPhone = '5550000001';
const restaurantPhone = '5550000002';
let app: FastifyInstance;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function post(url: string, payload: unknown) {
  return app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
}

describe('sesiones de cuenta por HTTP contra PostgreSQL migrado y aislado', () => {
  beforeAll(async () => {
    const [identity] = await db.$queryRaw<Array<{ database: string; username: string; users: bigint }>>`
      SELECT current_database() database, current_user username,
        (SELECT count(*) FROM "User") users`;
    if (identity.database !== 'account_http_test' || identity.username !== 'account_http_test' || identity.users !== 0n) {
      throw new Error('Refusing nonempty or unexpected test database');
    }
    const migrations = await db.$queryRaw<Array<{ migration_name: string }>>`
      SELECT "migration_name" FROM "_prisma_migrations"
      WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL
        AND "migration_name" IN (
          '20261215000000_account_sessions_prepare',
          '20261215000001_account_sessions_grants'
        )`;
    if (migrations.length !== 2) throw new Error('Required account session migrations are not applied');
    const [privileges] = await db.$queryRaw<Array<{ can_read: boolean; can_insert: boolean; can_update: boolean }>>`
      SELECT has_table_privilege('wingslab_local', '"AccountSession"', 'SELECT') AS can_read,
        has_table_privilege('wingslab_local', '"AccountSession"', 'INSERT') AS can_insert,
        has_table_privilege('wingslab_local', '"AccountSession"', 'UPDATE') AS can_update`;
    if (!privileges?.can_read || !privileges.can_insert || !privileges.can_update) {
      throw new Error('Application role lacks AccountSession privileges');
    }

    const hash = await bcrypt.hash(password, 4);
    await db.user.createMany({
      data: [
        {
          id: 'customer', email: 'customer@example.invalid', password: hash, phone: customerPhone,
          phoneNormalized: customerPhone, name: 'Cliente', role: 'CUSTOMER', region: 'test',
        },
        {
          id: 'owner', email: 'owner@example.invalid', password: hash, phone: restaurantPhone,
          phoneNormalized: restaurantPhone, name: 'Restaurante', role: 'RESTAURANT', region: 'test',
        },
      ],
    });
    await db.restaurant.create({
      data: {
        id: RESTAURANT_ID, userId: 'owner', name: 'Synthetic', description: 'Synthetic',
        address: 'Synthetic', latitude: 0, longitude: 0, region: 'test',
        contactPhone: restaurantPhone, email: 'restaurant@example.invalid', hasOwnDelivery: true,
      },
    });

    app = await buildApp({ enableSocketIO: false, enableJobs: false, enableRateLimit: false, jobs: {} });
  });

  afterAll(async () => {
    await app?.close();
    await db.$disconnect();
  });

  async function login(phone: string, url = '/auth/login') {
    const response = await post(url, { phone, password });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body).data as { token: string; refreshToken: string };
  }

  function profile(token: string) {
    return app.inject({ method: 'GET', url: '/auth/perfil', headers: bearer(token) });
  }

  it('inicia sesión, rota una sola vez, rechaza la reutilización y revoca en logout', async () => {
    const first = await login(customerPhone);
    const claims = app.jwt.verify(first.token) as { sub: string; role: string; sid: string; exp: number };
    expect(claims).toMatchObject({ sub: 'customer', role: 'CUSTOMER' });
    expect(claims.sid).toMatch(/^[0-9a-f-]{36}$/);
    expect(claims.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(15 * 60);

    expect((await profile(first.token)).statusCode).toBe(200);

    const rotated = await post('/auth/refresh', { refreshToken: first.refreshToken });
    expect(rotated.statusCode).toBe(200);
    const second = JSON.parse(rotated.body).data as { token: string; refreshToken: string };
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect((await profile(second.token)).statusCode).toBe(200);

    expect((await post('/auth/refresh', { refreshToken: first.refreshToken })).statusCode).toBe(401);
    expect((await post('/auth/refresh', { refreshToken: second.refreshToken })).statusCode).toBe(200);

    expect((await post('/auth/logout', { refreshToken: second.refreshToken })).statusCode).toBe(200);
    expect((await profile(second.token)).statusCode).toBe(401);
    expect((await post('/auth/refresh', { refreshToken: second.refreshToken })).statusCode).toBe(401);

    // Idempotente: un refresh consumido de la misma familia también revoca.
    expect((await post('/auth/logout', { refreshToken: first.refreshToken })).statusCode).toBe(200);
  });

  it('rechaza access tokens legacy sin sid y conserva la sesión del restaurante', async () => {
    const legacy = app.jwt.sign({ sub: 'customer', role: 'CUSTOMER' }, { expiresIn: 60 });
    expect((await profile(legacy)).statusCode).toBe(401);

    const restaurant = await login(restaurantPhone, '/auth/restaurant-login');
    expect((await profile(restaurant.token)).statusCode).toBe(200);
    expect((await post('/auth/logout', { refreshToken: restaurant.refreshToken })).statusCode).toBe(200);
    expect((await profile(restaurant.token)).statusCode).toBe(401);
  });

  it.each([
    ['comensal', customerPhone, '/auth/login'],
    ['restaurante', restaurantPhone, '/auth/restaurant-login'],
  ])('%s: una interacción prolonga la sesión y el sondeo no', async (_label, phone, loginPath) => {
    const first = await login(phone, loginPath);
    const { sid } = app.jwt.verify(first.token) as { sid: string };
    await db.$executeRaw`UPDATE "AccountSession" SET "idleExpiresAt" = clock_timestamp() + INTERVAL '1 day',
      "expiresAt" = clock_timestamp() + INTERVAL '1 day' WHERE "id" = ${sid}`;
    const before = await db.$queryRaw<Array<{ idle: Date }>>`
      SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${sid}`;
    const background = await post('/auth/refresh', { refreshToken: first.refreshToken, activity: false });
    expect(background.statusCode).toBe(200);
    const afterBackground = await db.$queryRaw<Array<{ idle: Date }>>`
      SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${sid}`;
    expect(afterBackground[0].idle.getTime()).toBe(before[0].idle.getTime());
    const active = await post('/auth/refresh', { refreshToken: JSON.parse(background.body).data.refreshToken, activity: true });
    expect(active.statusCode).toBe(200);
    const afterActivity = await db.$queryRaw<Array<{ idle: Date }>>`
      SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${sid}`;
    expect(afterActivity[0].idle.getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    expect((await post('/auth/logout', { refreshToken: JSON.parse(active.body).data.refreshToken })).statusCode).toBe(200);
  });

  it('solo permite una rotación simultánea del mismo refresh', async () => {
    const session = await login(customerPhone);
    const results = await Promise.all([
      post('/auth/refresh', { refreshToken: session.refreshToken }),
      post('/auth/refresh', { refreshToken: session.refreshToken }),
    ]);
    expect(results.map(result => result.statusCode).sort()).toEqual([200, 401]);
    const winner = results.find(result => result.statusCode === 200)!;
    const rotated = JSON.parse(winner.body).data as { token: string; refreshToken: string };
    expect((await profile(rotated.token)).statusCode).toBe(200);
    expect((await post('/auth/logout', { refreshToken: session.refreshToken })).statusCode).toBe(200);
    expect((await profile(rotated.token)).statusCode).toBe(401);
    expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(401);
  });

  it('logout concurrente con refresh deja revocada toda la familia', async () => {
    const session = await login(customerPhone);
    const [refresh, logout] = await Promise.all([
      post('/auth/refresh', { refreshToken: session.refreshToken }),
      post('/auth/logout', { refreshToken: session.refreshToken }),
    ]);
    expect(logout.statusCode).toBe(200);
    expect([200, 401]).toContain(refresh.statusCode);
    expect((await profile(session.token)).statusCode).toBe(401);
    if (refresh.statusCode === 200) {
      const rotated = JSON.parse(refresh.body).data as { token: string; refreshToken: string };
      expect((await profile(rotated.token)).statusCode).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: rotated.refreshToken })).statusCode).toBe(401);
    }
  });

  it('valida el cuerpo de refresh y logout sin filtrar detalles', async () => {
    const invalid = await post('/auth/refresh', { refreshToken: 'short' });
    expect(invalid.statusCode).toBe(400);
    expect(JSON.parse(invalid.body).error.code).toBe('INVALID_PAYLOAD');

    const unknown = 'A'.repeat(64);
    const missing = await post('/auth/refresh', { refreshToken: unknown });
    expect(missing.statusCode).toBe(401);
    expect(JSON.parse(missing.body).error.code).toBe('INVALID_REFRESH_TOKEN');

    const logout = await post('/auth/logout', { refreshToken: unknown });
    expect(logout.statusCode).toBe(200);
    expect(JSON.parse(logout.body)).toEqual({ success: true });
  });
});
