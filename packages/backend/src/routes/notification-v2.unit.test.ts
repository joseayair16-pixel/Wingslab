import Fastify from 'fastify';
import { registerNotificationRoutes } from './notification.routes';
import { mutateRestaurantWebPushV2, readRestaurantWebPushRevision } from '../services/restaurant-push-v2.service';

jest.mock('../config/database', () => ({ prisma: {} }));
jest.mock('../middleware/auth', () => ({ authenticate: async () => undefined }));
jest.mock('../services/driver-account-session.service', () => ({ validateDriverAccountSession: jest.fn() }));
jest.mock('../services/notification.service', () => ({
  isVapidConfigured: () => true,
  sendPushNotification: jest.fn(),
}));
jest.mock('../services/restaurant-push-v2.service', () => ({
  mutateRestaurantWebPushV2: jest.fn(),
  readRestaurantWebPushRevision: jest.fn(),
}));

const mutation = jest.mocked(mutateRestaurantWebPushV2);
const readRevision = jest.mocked(readRestaurantWebPushRevision);
const sid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const endpoint = 'https://web.push.apple.com/test-endpoint';

describe('rutas Web Push V2', () => {
  const app = Fastify();

  beforeAll(async () => {
    app.addHook('onRequest', async request => {
      (request as any).jwtVerify = async () => {
        (request as any).user = {
          sub: 'restaurant-user',
          role: request.headers['x-role'] || 'RESTAURANT',
          sid,
        };
      };
    });
    await registerNotificationRoutes(app);
    await app.ready();
  });

  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());

  it('returns only the fence revision to an authenticated restaurant session', async () => {
    readRevision.mockResolvedValue('7');
    const response = await app.inject({
      method: 'POST',
      url: '/notifications/web-push-v2/revision',
      payload: { endpoint },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, revision: '7' });
    expect(readRevision).toHaveBeenCalledWith(endpoint);
  });

  it('registers against the authenticated session and returns its exact binding', async () => {
    mutation.mockResolvedValue({ status: 'applied', revision: '8', bindingId: '11111111-1111-4111-8111-111111111111' });
    const payload = {
      action: 'register',
      endpoint,
      p256dh: 'p'.repeat(87),
      auth: 'a'.repeat(22),
      operationId: '11111111-1111-4111-8111-111111111111',
      expectedRevision: '7',
    };
    const response = await app.inject({
      method: 'POST',
      url: '/notifications/web-push-v2',
      payload,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true, status: 'applied', revision: '8', bindingId: payload.operationId,
    });
    expect(mutation).toHaveBeenCalledWith({
      userId: 'restaurant-user', role: 'RESTAURANT', sessionId: sid,
    }, payload);
  });

  it('does not allow a non-restaurant account to inspect or mutate this registration', async () => {
    const revisionResponse = await app.inject({
      method: 'POST',
      url: '/notifications/web-push-v2/revision',
      headers: { 'x-role': 'CUSTOMER' },
      payload: { endpoint },
    });
    const mutationResponse = await app.inject({
      method: 'POST',
      url: '/notifications/web-push-v2',
      headers: { 'x-role': 'CUSTOMER' },
      payload: {},
    });
    expect(revisionResponse.statusCode).toBe(401);
    expect(mutationResponse.statusCode).toBe(401);
    expect(readRevision).not.toHaveBeenCalled();
    expect(mutation).not.toHaveBeenCalled();
  });
});
