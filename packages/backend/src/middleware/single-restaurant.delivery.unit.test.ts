import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { UserRole } from '@prisma/client';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { authenticate, authorize } from './auth';
import { registerSingleRestaurantBoundary } from './single-restaurant';
import { registerDriverDeliveryAccountRoutes } from '../routes/driver-delivery-account.routes';
import { registerDriverDeliveryCountRoutes } from '../routes/driver-delivery-count.routes';
import { claimedOwnDeliveryActionById } from '../services/own-delivery.service';
import { countDriverConfirmationsToday } from '../services/delivery-confirmation-audit.service';
import { accountDeliverySecurityInterlockSatisfied } from '../routes/driver-delivery-account.interlock';
import { validateDriverAccountSession } from '../services/driver-account-session.service';

jest.mock('../config/database', () => ({ prisma: {
  driver: { findFirst: jest.fn() }, restaurant: { findUnique: jest.fn() },
  user: { findUnique: jest.fn() }, $queryRaw: jest.fn(),
} }));
jest.mock('../services/own-delivery.service', () => ({
  claimedOwnDeliveryActionById: jest.fn(),
  readClaimedOwnDeliveryById: jest.fn(),
}));
jest.mock('../services/qr-delivery-claim.service', () => ({ claimQrDelivery: jest.fn() }));
jest.mock('../services/delivery-confirmation-audit.service', () => ({ countDriverConfirmationsToday: jest.fn() }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../routes/driver-delivery-account.interlock', () => ({
  accountDeliverySecurityInterlockSatisfied: jest.fn(() => true),
}));
jest.mock('../services/driver-account-session.service', () => ({ validateDriverAccountSession: jest.fn() }));

const flags = ['WINGSLAB_DRIVER_DELIVERY_API_ENABLED', 'WINGSLAB_QR_CLAIM_BEARER_PROTECTION', 'WINGSLAB_QR_CLAIM_MIGRATION_ENABLED'];

describe('single restaurant delivery boundary with actual routes', () => {
  let app: ReturnType<typeof Fastify>;
  let old: Array<string | undefined>;
  let driver: string;
  let third: string;
  let owner: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(accountDeliverySecurityInterlockSatisfied).mockReturnValue(true);
    jest.mocked(validateDriverAccountSession).mockResolvedValue(true);
    old = flags.map(k => process.env[k]);
    flags.forEach(k => { process.env[k] = '1'; });
    jest.mocked(prisma.driver.findFirst).mockImplementation(async (args: any) =>
      args.where.userId === 'driver-user' ? { id: 'driver' } as never : null);
    jest.mocked(prisma.restaurant.findUnique).mockResolvedValue({ userId: 'owner' } as never);
    jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE' } as never);
    jest.mocked(prisma.$queryRaw).mockImplementation(async (sql: any) =>
      (String(sql).includes('SELECT d."id"') ? [{ id: 'driver' }] : [{ ok: true }]) as never);
    jest.mocked(countDriverConfirmationsToday).mockResolvedValue(2);
    jest.mocked(claimedOwnDeliveryActionById).mockResolvedValue({ changed: false, order: { id: 'order', status: 'READY', paymentStatus: 'PENDING' } } as never);
    app = Fastify();
    app.decorate('io', {} as any);
    await app.register(jwt, { secret: 'hermetic-test-secret' });
    registerSingleRestaurantBoundary(app);
    await registerDriverDeliveryAccountRoutes(app);
    await registerDriverDeliveryCountRoutes(app);
    await app.register(async child => {
      child.addHook('preHandler', authenticate);
      child.addHook('preHandler', authorize([UserRole.RESTAURANT]));
      child.get('/restaurant-panel/probe', async () => ({ ok: true }));
    });
    app.post('/other', async () => ({ ok: true }));
    app.post('/wingslab/driver/delivery/history', async () => ({ ok: true }));
    app.get('/wingslab/driver/delivery/history/other', async () => ({ ok: true }));
    driver = `Bearer ${app.jwt.sign({ sub: 'driver-user', role: 'DRIVER', scope: 'wingslab-driver-account' })}`;
    third = `Bearer ${app.jwt.sign({ sub: 'third', role: 'DRIVER', scope: 'wingslab-driver-account' })}`;
    owner = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
  });

  afterEach(async () => {
    await app.close();
    flags.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i]; });
  });

  it('permits a scoped active driver on count and delivery actions', async () => {
    expect((await app.inject({ method: 'GET', url: '/wingslab/driver/delivery/count-today', headers: { authorization: driver } })).json().data.count).toBe(2);
    for (const action of ['start', 'arrive', 'location', 'deliver']) {
      const url = `/wingslab/driver/delivery/orders/order/${action}`;
      const payload = { claimVersion: '00000000-0000-4000-8000-000000000001' };
      expect((await app.inject({ method: 'POST', url, headers: { authorization: driver }, payload })).statusCode).toBe(200);
      expect(claimedOwnDeliveryActionById).toHaveBeenCalledWith(prisma, 'driver-user', 'order', action, payload);
    }
    expect((await app.inject({ method: 'GET', url: '/wingslab/driver/delivery/count-today', headers: { authorization: third } })).statusCode).toBe(403);
    expect(jest.mocked(prisma.driver.findFirst).mock.calls[0][0]).toMatchObject({ where: { restaurantId: RESTAURANT_ID, status: 'ACTIVE', restaurant: { hasOwnDelivery: true } } });
  });

  it('rejects foreign identifiers and routes outside the driver scope', async () => {
    expect((await app.inject({ method: 'POST', url: '/wingslab/driver/delivery/orders/order/start', headers: { authorization: driver }, payload: { driverId: 'x' } })).statusCode).toBe(403);
    expect(claimedOwnDeliveryActionById).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'POST', url: '/other', headers: { authorization: driver } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/wingslab/driver/delivery/orders/order/start', headers: { authorization: owner } })).statusCode).toBe(401);
  });

  it('allows only the exact history GET for an active scoped driver and still validates its session', async () => {
    const url = '/wingslab/driver/delivery/history';
    const response = await app.inject({ url: `${url}?limit=1`, headers: { authorization: driver } });
    expect(response.statusCode).toBe(200);
    expect(validateDriverAccountSession).toHaveBeenCalledWith(undefined, 'driver-user');
    expect((await app.inject({ url, headers: { authorization: third } })).statusCode).toBe(403);
    expect((await app.inject({ url, headers: { authorization: owner } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, headers: { authorization: driver } })).statusCode).toBe(403);
    expect((await app.inject({ url: `${url}/other`, headers: { authorization: driver } })).statusCode).toBe(403);
    const wrongScope = `Bearer ${app.jwt.sign({ sub: 'driver-user', role: 'DRIVER', scope: 'other' })}`;
    expect((await app.inject({ url, headers: { authorization: wrongScope } })).statusCode).toBe(403);
    jest.mocked(validateDriverAccountSession).mockResolvedValue(false);
    expect((await app.inject({ url, headers: { authorization: driver } })).statusCode).toBe(401);
  });

  it('allows the exact summary GET only for the active scoped driver', async () => {
    const url = '/wingslab/driver/delivery/history/summary?period=day';
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
      .mockResolvedValueOnce([{ id: 'driver' }] as never)
      .mockResolvedValueOnce([{ count: 0n, start: new Date('2026-12-07T06:00:00Z'), end: new Date('2026-12-08T06:00:00Z') }] as never);
    expect((await app.inject({ url, headers: { authorization: driver } })).statusCode).toBe(200);
    expect((await app.inject({ url, headers: { authorization: third } })).statusCode).toBe(403);
    expect((await app.inject({ url, headers: { authorization: owner } })).statusCode).toBe(401);
  });

  it('stays closed when the account interlock is off', async () => {
    jest.mocked(accountDeliverySecurityInterlockSatisfied).mockReturnValue(false);
    const closed = Fastify();
    await closed.register(jwt, { secret: 'hermetic-test-secret' });
    registerSingleRestaurantBoundary(closed);
    await registerDriverDeliveryAccountRoutes(closed);
    try {
      expect((await closed.inject({ method: 'GET', url: '/wingslab/driver/delivery/orders', headers: { authorization: driver } })).statusCode).toBe(404);
      expect((await closed.inject({ method: 'POST', url: '/wingslab/driver/delivery/orders/order/start', headers: { authorization: driver } })).statusCode).toBe(404);
    } finally { await closed.close(); }
  });
});
