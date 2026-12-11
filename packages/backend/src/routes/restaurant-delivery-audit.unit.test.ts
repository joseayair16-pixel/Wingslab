import { buildApp } from '../app';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import * as delivery from '../services/own-delivery.service';
import * as interlock from './driver-delivery-account.interlock';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn().mockResolvedValue(undefined) }));

const flags = {
  WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1',
  WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1',
  WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1',
};

describe('auditoría de entrega desde restaurante', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  async function setup(enabled: boolean, interlockOpen: boolean) {
    Object.assign(process.env, flags);
    if (!enabled) delete process.env.WINGSLAB_DRIVER_DELIVERY_API_ENABLED;
    jest.spyOn(interlock, 'accountDeliverySecurityInterlockSatisfied').mockReturnValue(interlockOpen);
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ id: RESTAURANT_ID, userId: 'owner', status: 'ACTIVE' } as never);
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({ id: RESTAURANT_ID, userId: 'owner', status: 'ACTIVE' } as never);
    const complete = jest.spyOn(delivery, 'completeUnassignedOwnDeliveryByRestaurant').mockResolvedValue({
      id: 'order', customer: { user: { id: 'customer' } },
    } as never);
    const app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
    const authorization = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
    return { app, authorization, complete };
  }

  test.each([false, true])('cuenta activa conecta auditoría con actor verificado, emergencia=%s', async (emergency) => {
    const { app, authorization, complete } = await setup(true, true);
    try {
      const response = await app.inject({
        method: 'PATCH', url: '/restaurant-panel/pedidos/order/entregado', headers: { authorization },
        payload: { emergency, reason: 'Synthetic emergency', cashReceived: true, actorUserId: 'forged' },
      });
      expect(response.statusCode).toBe(200);
      expect(complete).toHaveBeenCalledWith(prisma, 'owner', 'order',
        { emergency, reason: 'Synthetic emergency', cashReceived: true }, { auditAccountConfirmation: true });
    } finally { await app.close(); }
  });

  test.each([[false, true], [true, false]])('modo cerrado conserva comportamiento legacy: flags=%s interlock=%s', async (enabled, open) => {
    const { app, authorization, complete } = await setup(enabled, open);
    try {
      const response = await app.inject({ method: 'PATCH', url: '/restaurant-panel/pedidos/order/entregado', headers: { authorization }, payload: {} });
      expect(response.statusCode).toBe(200);
      expect(complete).toHaveBeenCalledWith(prisma, 'owner', 'order', {}, { auditAccountConfirmation: false });
    } finally { await app.close(); }
  });

  test('rechaza sesión sin verificar antes de llamar al servicio', async () => {
    const { app, complete } = await setup(true, true);
    try {
      const response = await app.inject({ method: 'PATCH', url: '/restaurant-panel/pedidos/order/entregado', payload: {} });
      expect(response.statusCode).toBe(401);
      expect(complete).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});
