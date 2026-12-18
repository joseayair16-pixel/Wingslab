const prisma = {
  notificationRetry: {
    upsert: jest.fn(),
  },
};

jest.mock('../config/database', () => ({ prisma }));
jest.mock('../utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));

import { enqueueNotificationRetry, MAX_RETRY_ATTEMPTS } from './notification-retry.service';

describe('cola de reintentos de notificaciones', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.notificationRetry.upsert.mockResolvedValue({});
  });

  it('reencola un evento existente reiniciando intentos y próximo envío', async () => {
    const before = Date.now();
    await enqueueNotificationRetry('user-1', {
      title: 'Pedido en camino',
      body: 'Tu pedido ya salió.',
      data: { orderId: 'order-1', event: 'order:in-transit' },
    }, 'Fallo temporal de Web Push', 'sub-1');

    const arg = prisma.notificationRetry.upsert.mock.calls[0][0];
    expect(arg.where.dedupeKey).toBe('user-1:order-1:order:in-transit:web:sub-1');
    expect(arg.update.attempts).toBe(0);
    expect(arg.update.maxAttempts).toBe(MAX_RETRY_ATTEMPTS);
    expect(arg.update.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(arg.update.expiresAt.getTime() - before).toBe(30 * 60 * 1000);
    expect(arg.create.maxAttempts).toBe(MAX_RETRY_ATTEMPTS);
  });
});
