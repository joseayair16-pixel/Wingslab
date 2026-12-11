import Fastify from 'fastify';
import { prisma } from '../config/database';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';
import { registerOrderChatRoutes } from './order-chat.routes';

jest.mock('../config/database', () => ({
  prisma: {
    order: { findUnique: jest.fn() },
    orderMessage: { findMany: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
  },
}));
jest.mock('../middleware/auth', () => ({
  authenticate: async () => undefined,
  getAuthenticatedUser: (request: any) => ({ sub: request.headers['x-test-user'] }),
}));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn(async () => undefined) }));
jest.mock('../utils/request-context', () => ({ getOrCreateRequestContext: () => ({ requestId: 'test' }) }));

const db = prisma as any;
const order = (status: string) => ({
  id: 'order', status, orderReference: '1',
  customer: { user: { id: 'customer', name: 'Customer' } },
  restaurant: { userId: 'restaurant', name: 'Restaurant' },
});

describe('order chat access', () => {
  const app = Fastify();
  beforeAll(async () => { await registerOrderChatRoutes(app); await app.ready(); });
  afterAll(async () => { await app.close(); });
  beforeEach(() => {
    jest.clearAllMocks();
    db.orderMessage.findMany.mockResolvedValue([]);
    db.orderMessage.updateMany.mockResolvedValue({ count: 0 });
    db.orderMessage.create.mockImplementation(async ({ data }: any) => ({
      ...data, id: 'message', isRead: false, createdAt: new Date(0),
    }));
  });

  const request = (method: 'GET' | 'POST', user: string) => app.inject({
    method, url: '/orders/order/messages', headers: { 'x-test-user': user },
    ...(method === 'POST' ? { payload: { content: 'hello' } } : {}),
  });

  test.each(['GET', 'POST'] as const)('%s conceals existence and status from outsiders', async method => {
    db.order.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(order('PREPARING')).mockResolvedValueOnce(order('DELIVERED'));
    const missing = await request(method, 'outsider');
    const active = await request(method, 'outsider');
    const closed = await request(method, 'outsider');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: { code: 'NOT_FOUND', message: 'El pedido no existe.' } });
    expect([active.statusCode, active.json()]).toEqual([missing.statusCode, missing.json()]);
    expect([closed.statusCode, closed.json()]).toEqual([missing.statusCode, missing.json()]);
    expect(db.orderMessage.findMany).not.toHaveBeenCalled();
    expect(db.orderMessage.updateMany).not.toHaveBeenCalled();
    expect(db.orderMessage.create).not.toHaveBeenCalled();
    expect(emitNotification).not.toHaveBeenCalled();
    expect(sendPushNotification).not.toHaveBeenCalled();
  });

  test.each(['customer', 'restaurant'])('%s retains access and closed-chat behavior', async user => {
    db.order.findUnique.mockResolvedValue(order('DELIVERED'));
    for (const method of ['GET', 'POST'] as const) {
      const response = await request(method, user);
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('CHAT_CLOSED');
    }
    expect(db.orderMessage.findMany).not.toHaveBeenCalled();
    expect(db.orderMessage.create).not.toHaveBeenCalled();

    db.order.findUnique.mockResolvedValue(order('PREPARING'));
    expect((await request('GET', user)).statusCode).toBe(200);
    expect(db.orderMessage.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ senderRole: user === 'customer' ? 'RESTAURANT' : 'CUSTOMER' }),
    }));
    const sent = await request('POST', user);
    expect(sent.statusCode).toBe(201);
    expect(sent.json().message).toMatchObject({
      senderId: user, senderRole: user === 'customer' ? 'CUSTOMER' : 'RESTAURANT',
      senderName: user === 'customer' ? 'Customer' : 'Restaurant', content: 'hello',
    });
    expect(emitNotification).toHaveBeenCalledWith(
      undefined, user === 'customer' ? 'restaurant' : 'customer',
      user === 'customer' ? 'RESTAURANT' : 'CUSTOMER',
      'order_chat:message_received', expect.any(Object), expect.any(Object),
    );
    expect(sendPushNotification).toHaveBeenCalledTimes(1);
  });
});
