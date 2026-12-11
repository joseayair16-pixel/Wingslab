import { UserRole } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { RESTAURANT_ID } from '../config/single-restaurant';

import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as orderService from '../services/order.service';
import * as socketService from '../services/socket.service';
import * as orderWorkflowService from '../services/order-workflow.service';

jest.mock('../services/account-session.service', () => ({
  verifyAccountSession: jest.fn(async (id: unknown, userId: unknown) => id === `synthetic-session:${userId}`),
}));

const VALID_ORDER_PAYLOAD = {
  restaurantId: RESTAURANT_ID,
  items: [{ productId: 'test-product-1', quantity: 1 }],
  fulfillmentType: 'DELIVERY',
  deliveryAddress: {
    street: 'Calle Test',
    number: '123',
    neighborhood: 'Centro',
    city: 'Ciudad',
    state: 'Estado',
    zipCode: '12345',
    country: 'México',
    latitude: 19.4326,
    longitude: -99.1332,
  },
  paymentMethod: 'CASH',
  notes: 'Test order',
};

function parseJson<T>(payload: string): T {
  return JSON.parse(payload) as T;
}

describe('order security validation', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({
      enableRateLimit: false,
      enableSocketIO: false,
      enableJobs: false,
    });
  });

  beforeEach(() => {
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => ({
      status: 'ACTIVE',
      role: where?.id?.startsWith('restaurant-') ? UserRole.RESTAURANT : UserRole.CUSTOMER,
    }) as never);
    jest.spyOn(prisma.product, 'findFirst').mockResolvedValue({ id: 'test-product-1', restaurantId: RESTAURANT_ID } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-1',
      status: 'ACTIVE',
    } as never);
    jest.spyOn(orderService, 'createOrderForCustomer').mockResolvedValue({
      order: {
        id: 'mock-order-1',
        orderReference: 'SAD-REF-001',
        dailyCounter: 1,
        totalAmount: 100,
        paymentMethod: 'CASH',
        createdAt: new Date(),
        restaurant: { id: RESTAURANT_ID, userId: 'restaurant-user-1' },
        customer: { user: { name: 'Test Customer' } },
      },
      isDuplicate: false,
    } as any);
    jest.spyOn(orderWorkflowService, 'enqueueRestaurantOrder').mockResolvedValue({
      position: 1,
      queueLength: 1,
    } as any);
    jest.spyOn(socketService, 'emitNotification').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  function createToken(payload: { sub: string; phone: string; role: UserRole }) {
    return app.jwt.sign({ ...payload, sid: `synthetic-session:${payload.sub}` });
  }

  describe('esquema de entrada (Zod)', () => {
    it('acepta locationVerified: true en el body', async () => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: { ...VALID_ORDER_PAYLOAD, locationVerified: true },
      });

      expect(response.statusCode).toBe(201);
    });

    it('acepta locationVerified: false en el body', async () => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: { ...VALID_ORDER_PAYLOAD, locationVerified: false },
      });

      expect(response.statusCode).toBe(201);
    });

    it('locationVerified por defecto es false si no se envía', async () => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: VALID_ORDER_PAYLOAD,
      });

      expect(response.statusCode).toBe(201);
    });

    it.each(['TRANSFER', 'DEBIT_CARD', 'DIGITAL_WALLET'])('rechaza el método retirado %s', async paymentMethod => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          ...VALID_ORDER_PAYLOAD,
          paymentMethod,
        },
      });

      expect(response.statusCode).toBe(400);
      const body = parseJson<any>(response.payload);
      expect(body.success).toBe(false);
    });

    it('rechaza DELIVERY sin dirección', async () => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: { ...VALID_ORDER_PAYLOAD, deliveryAddress: undefined },
      });

      expect(response.statusCode).toBe(400);
    });

    it('rechaza items vacío', async () => {
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      const response = await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: { ...VALID_ORDER_PAYLOAD, items: [] },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  it('rechaza referencias de comprobantes incluso junto con efectivo', async () => {
    const token = await createToken({
      sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/pedidos',
      headers: { authorization: `Bearer ${token}` },
      payload: { ...VALID_ORDER_PAYLOAD, paymentProofUrl: 'https://example.com/legacy-proof.jpg' },
    });

    expect(response.statusCode).toBe(400);
    expect(orderService.createOrderForCustomer).not.toHaveBeenCalled();
  });

  describe('servicio: ubicación y pago', () => {
    it('pasa locationVerified=true al servicio', async () => {
      const spy = jest.spyOn(orderService, 'createOrderForCustomer');
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          ...VALID_ORDER_PAYLOAD,
          paymentMethod: 'CASH' as const,
          locationVerified: true,
        },
      });

      expect(spy).toHaveBeenCalled();
      const input = spy.mock.calls[0][0].input;
      expect(input.locationVerified).toBe(true);
    });

    it('locationVerified=false por defecto al servicio', async () => {
      const spy = jest.spyOn(orderService, 'createOrderForCustomer');
      const token = await createToken({
        sub: 'customer-1', phone: '+5215511111111', role: UserRole.CUSTOMER,
      });

      await app.inject({
        method: 'POST',
        url: '/pedidos',
        headers: { authorization: `Bearer ${token}` },
        payload: VALID_ORDER_PAYLOAD,
      });

      expect(spy).toHaveBeenCalled();
      const input = spy.mock.calls[0][0].input;
      expect(input.locationVerified).toBe(false);
    });
  });
});
