import { buildApp } from '../app';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));

test('confirmación de efectivo rechaza una lectura PICKED_UP anterior a la recuperación', async () => {
  jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
  jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ id: RESTAURANT_ID, userId: 'owner', status: 'ACTIVE' } as never);
  jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({ id: RESTAURANT_ID, userId: 'owner', status: 'ACTIVE' } as never);
  jest.spyOn(prisma.order, 'findFirst').mockResolvedValue({
    id: 'order', status: 'PICKED_UP', paymentMethod: 'CASH', restaurant: { userId: 'owner' },
  } as never);
  const update = jest.spyOn(prisma.order, 'updateMany').mockResolvedValue({ count: 0 });
  const app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
  try {
    const authorization = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
    const response = await app.inject({ method: 'PATCH', url: '/restaurant-panel/pedidos/order/confirmar-pago-efectivo', headers: { authorization } });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('ORDER_STATE_CHANGED');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: 'PICKED_UP', paymentMethod: 'CASH', noShowReleasedAt: null }),
    }));
  } finally {
    await app.close();
    jest.restoreAllMocks();
  }
});
