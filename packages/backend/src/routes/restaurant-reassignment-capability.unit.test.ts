import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { registerDriverDeliveryAccountRoutes } from './driver-delivery-account.routes';
import { prisma } from '../config/database';
import { accountDeliverySecurityInterlockSatisfied } from './driver-delivery-account.interlock';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: async () => true,
}));

jest.mock('../config/database', () => ({
  prisma: { $queryRaw: jest.fn(), user: { findUnique: jest.fn() }, restaurant: { findFirst: jest.fn() } },
}));
jest.mock('./driver-delivery-account.interlock', () => ({ accountDeliverySecurityInterlockSatisfied: jest.fn() }));

const url = '/wingslab/restaurant/delivery/reassignment-capability';
const flags = ['WINGSLAB_DRIVER_DELIVERY_API_ENABLED', 'WINGSLAB_QR_CLAIM_BEARER_PROTECTION',
  'WINGSLAB_QR_CLAIM_MIGRATION_ENABLED', 'WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB',
  'WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB', 'WINGSLAB_RELEASE_LEGACY_WRITERS_CONTROLLED',
  'WINGSLAB_RELEASE_LOCAL_PRODUCTION_MODE', 'WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED',
  'WINGSLAB_DEPLOYMENT_TARGET', 'WINGSLAB_ENVIRONMENT', 'WINGSLAB_PROFILE', 'NODE_ENV'] as const;

describe('capacidad de reasignación', () => {
  const saved = Object.fromEntries(flags.map(key => [key, process.env[key]]));
  let app: ReturnType<typeof Fastify>;
  async function start() {
    app = Fastify();
    await app.register(jwt, { secret: 'synthetic-test-secret' });
    await registerDriverDeliveryAccountRoutes(app);
    return `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
  }
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(accountDeliverySecurityInterlockSatisfied).mockReturnValue(true);
    flags.forEach(key => { process.env[key] = '1'; });
    jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    jest.mocked(prisma.restaurant.findFirst).mockResolvedValue({ id: 'restaurant' } as never);
    jest.mocked(prisma.$queryRaw).mockResolvedValue([{ ok: true }] as never);
  });
  afterEach(async () => {
    if (app) await app.close();
    flags.forEach(key => { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; });
  });
  test('requiere autenticación de restaurante', async () => {
    await start();
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    jest.mocked(prisma.user.findUnique).mockResolvedValueOnce({ status: 'ACTIVE', role: 'DRIVER' } as never);
    const driver = `Bearer ${app.jwt.sign({ sub: 'driver', role: 'DRIVER' })}`;
    expect((await app.inject({ method: 'GET', url, headers: { authorization: driver } })).statusCode).toBe(403);
  });
  test.each(flags.slice(0, 4))('flag %s cerrado devuelve false', async flag => {
    delete process.env[flag];
    const authorization = await start();
    const response = await app.inject({ method: 'GET', url, headers: { authorization } });
    expect(response.json()).toEqual({ success: true, data: { enabled: false } });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  test.each([
    ['local', 'container', '1', true],
    ['production', 'container', '1', false],
    ['local', 'host', '1', false],
    ['local', 'container', '0', false],
  ])('release con NODE_ENV production requiere opt-in local (%s, %s, %s)', async (environment, profile, optIn, expected) => {
    Object.assign(process.env, { NODE_ENV: 'production', WINGSLAB_ENVIRONMENT: environment,
      WINGSLAB_PROFILE: profile, WINGSLAB_RELEASE_LOCAL_PRODUCTION_MODE: optIn });
    const authorization = await start();
    const response = await app.inject({ method: 'GET', url: '/wingslab/restaurant/delivery/release-capability', headers: { authorization } });
    expect(response.json().data.enabled).toBe(expected);
  });
  test('release en Railway staging se habilita solo con sus banderas explícitas', async () => {
    Object.assign(process.env, {
      NODE_ENV: 'production', WINGSLAB_ENVIRONMENT: 'staging', WINGSLAB_PROFILE: 'railway',
      WINGSLAB_DEPLOYMENT_TARGET: 'railway', WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED: '1',
    });
    delete process.env.WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB;
    const authorization = await start();
    expect((await app.inject({ method: 'GET', url: '/wingslab/restaurant/delivery/release-capability', headers: { authorization } })).json().data.enabled).toBe(false);
    process.env.WINGSLAB_DRIVER_DELIVERY_RELEASE_LAB = '1';
    await app.close();
    const enabledAuthorization = await start();
    expect((await app.inject({ method: 'GET', url: '/wingslab/restaurant/delivery/release-capability', headers: { authorization: enabledAuthorization } })).json().data.enabled).toBe(true);
  });
  test('interlock general cerrado devuelve false aunque las banderas estén activas', async () => {
    jest.mocked(accountDeliverySecurityInterlockSatisfied).mockReturnValue(false);
    const authorization = await start();
    expect((await app.inject({ method: 'GET', url, headers: { authorization } })).json().data.enabled).toBe(false);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  test('requiere restaurante autorizado y migraciones completas; falla cerrado', async () => {
    const authorization = await start();
    const get = () => app.inject({ method: 'GET', url, headers: { authorization } });
    expect((await get()).json().data.enabled).toBe(true);
    const calls = jest.mocked(prisma.$queryRaw).mock.calls;
    expect(calls[0][1]).toContain('20261208000000_qr_claim_reassignment');
    expect(calls[0][1]).toContain('20261209000000_qr_reassignment_audit');
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never);
    expect((await get()).json().data.enabled).toBe(false);
    jest.mocked(prisma.$queryRaw).mockRejectedValueOnce(new Error('unavailable'));
    expect((await get()).json().data.enabled).toBe(false);
    jest.mocked(prisma.restaurant.findFirst).mockResolvedValueOnce(null);
    expect((await get()).json().data.enabled).toBe(false);
    jest.mocked(prisma.restaurant.findFirst).mockRejectedValueOnce(new Error('unavailable'));
    expect((await get()).json().data.enabled).toBe(false);
  });
});
