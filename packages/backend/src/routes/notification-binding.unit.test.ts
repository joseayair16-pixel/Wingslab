import Fastify from 'fastify';
import { registerNotificationRoutes } from './notification.routes';
import { prisma } from '../config/database';

jest.mock('../config/database', () => ({
  prisma: {
    fcmToken: { upsert: jest.fn(), deleteMany: jest.fn() },
    pushSubscription: { upsert: jest.fn(), deleteMany: jest.fn() },
  },
}));
jest.mock('../middleware/auth', () => ({ authenticate: async () => undefined }));
jest.mock('../services/driver-account-session.service', () => ({ validateDriverAccountSession: jest.fn() }));
jest.mock('../services/notification.service', () => ({
  isVapidConfigured: () => true, sendPushNotification: jest.fn(),
}));

describe('generaciones de asociación push', () => {
  const app = Fastify();
  const rows: Record<string, any> = {};
  const fcm = jest.mocked(prisma.fcmToken);
  const web = jest.mocked(prisma.pushSubscription);
  const endpoint = 'https://fcm.googleapis.com/example';
  beforeAll(async () => {
    app.addHook('onRequest', async request => {
      (request as any).jwtVerify = async () => {
        (request as any).user = {
          sub: request.headers['x-user'] || 'A',
          role: 'CUSTOMER',
          ...(request.headers['x-sid'] ? { sid: request.headers['x-sid'] } : {}),
        };
      };
    });
    await registerNotificationRoutes(app);
    await app.ready();
  });
  afterAll(async () => { await app.close(); });
  beforeEach(() => {
    for (const key of Object.keys(rows)) delete rows[key];
    for (const [model, field] of [[fcm, 'token'], [web, 'endpoint']] as const) {
      (model.upsert as jest.Mock).mockImplementation(async ({ where, create, update }) => {
        const key = where[field];
        rows[key] = rows[key] ? { ...rows[key], ...update } : create;
        return rows[key];
      });
      (model.deleteMany as jest.Mock).mockImplementation(async ({ where }) => {
        const key = where[field];
        const row = rows[key];
        if (row && Object.entries(where).every(([k, v]) => (row[k] ?? null) === v)) {
          delete rows[key];
          return { count: 1 };
        }
        return { count: 0 };
      });
    }
  });

  test.each([
    ['fcm', 'A'], ['fcm', 'B'], ['web', 'A'], ['web', 'B'],
  ])('%s: unpair antiguo no borra registro nuevo de %s', async (kind, nextUser) => {
    const register = async (user: string) => {
      const response = await app.inject({
        method: 'POST', url: kind === 'fcm' ? '/notifications/fcm-token' : '/notifications/subscribe',
        headers: { 'x-user': user },
        payload: kind === 'fcm' ? { token: 'device' } : { endpoint, keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) } },
      });
      expect(response.statusCode).toBe(200);
      return response.json().bindingId as string;
    };
    const old = await register('A');
    const current = await register(nextUser);
    expect(old).not.toBe(current);
    const id = kind === 'fcm' ? { fcmToken: 'device' } : { endpoint };
    const binding = kind === 'fcm' ? { fcmBindingId: old } : { endpointBindingId: old };
    const unpair = (payload: object) => app.inject({ method: 'POST', url: '/notifications/unpair', payload });
    await unpair({ ...id, ...binding });
    await unpair(id); // legacy pending request
    expect(rows[kind === 'fcm' ? 'device' : endpoint].bindingId).toBe(current);
    const currentBinding = kind === 'fcm' ? { fcmBindingId: current } : { endpointBindingId: current };
    await unpair({ ...id, ...currentBinding });
    expect(rows[kind === 'fcm' ? 'device' : endpoint]).toBeUndefined();
  });

  test('DELETE autenticado tardío no borra la generación nueva', async () => {
    const first = await app.inject({ method: 'POST', url: '/notifications/fcm-token', payload: { token: 'device' } });
    const second = await app.inject({ method: 'POST', url: '/notifications/fcm-token', payload: { token: 'device' } });
    await app.inject({ method: 'DELETE', url: '/notifications/fcm-token', payload: { token: 'device', bindingId: first.json().bindingId } });
    expect(rows.device.bindingId).toBe(second.json().bindingId);
  });

  test('una desvinculación legacy solo elimina filas legacy', async () => {
    rows.device = { token: 'device', userId: 'A', bindingId: null };
    const result = await app.inject({ method: 'POST', url: '/notifications/unpair', payload: { fcmToken: 'device' } });
    expect(result.statusCode).toBe(200);
    expect(rows.device).toBeUndefined();
  });

  test('FCM guarda la sesión autenticada que registró el dispositivo', async () => {
    const sid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const result = await app.inject({
      method: 'POST', url: '/notifications/fcm-token',
      headers: { 'x-sid': sid },
      payload: { token: 'with-session', platform: 'android' },
    });
    expect(result.statusCode).toBe(200);
    expect(rows['with-session']).toMatchObject({ userId: 'A', sessionId: sid });
  });
});
