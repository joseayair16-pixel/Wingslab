import Fastify from 'fastify';
import { registerDriverDeliveryAccountRoutes } from './driver-delivery-account.routes';

jest.mock('../config/database', () => ({ prisma: { $queryRaw: jest.fn(), $transaction: jest.fn() } }));

test('el interlock real bloquea todas las rutas aun con todos los flags', async () => {
  const keys = ['WINGSLAB_DRIVER_DELIVERY_API_ENABLED', 'WINGSLAB_QR_CLAIM_BEARER_PROTECTION', 'WINGSLAB_QR_CLAIM_MIGRATION_ENABLED'] as const;
  const old = keys.map(key => process.env[key]);
  keys.forEach(key => { process.env[key] = '1'; });
  const app = Fastify();
  try {
    await registerDriverDeliveryAccountRoutes(app);
    for (const [method, url] of [
      ['POST', '/wingslab/driver/delivery/claim'],
      ['GET', '/wingslab/driver/delivery/orders'],
      ['GET', '/wingslab/driver/delivery/orders/123'],
      ['POST', '/wingslab/driver/delivery/orders/123/start'],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(404);
    }
  } finally {
    await app.close();
    keys.forEach((key, index) => {
      if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index];
    });
  }
});
