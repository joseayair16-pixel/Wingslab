import { DriverAvailability, OrderStatus, UserRole } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { RESTAURANT_ID } from '../config/single-restaurant';

import { buildApp } from '../app';
import { prisma } from '../config/database';
import { AppError } from '../errors/app-error';
import * as orderService from '../services/order.service';
import * as orderWorkflowService from '../services/order-workflow.service';
import * as socketService from '../services/socket.service';

jest.mock('../services/account-session.service', () => ({
  verifyAccountSession: jest.fn(async (id: unknown, userId: unknown) => id === `synthetic-session:${userId}`),
}));

function parseJson<T>(payload: string): T {
  return JSON.parse(payload) as T;
}

function orderMetaMatcher(orderId: string): unknown {
  return expect.objectContaining({
    requestId: expect.any(String) as unknown,
    orderId,
  }) as unknown;
}

describe('http integration contracts', () => {
  let app: FastifyInstance;
  let authenticatedRestaurantUser = 'restaurant-user-1';

  beforeAll(async () => {
    app = await buildApp({
      enableRateLimit: false,
      enableSocketIO: true,
      enableJobs: false,
    });
  });

  beforeEach(() => {
    // El middleware de auth consulta el estado del usuario; concedemos ACTIVE
    // salvo en los tests que mockean SUSPENDED a propósito.
    authenticatedRestaurantUser = 'restaurant-user-1';
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => ({
      status: 'ACTIVE',
      role: where?.id?.startsWith('restaurant-user') ? UserRole.RESTAURANT :
        where?.id?.startsWith('driver-user') ? UserRole.DRIVER : UserRole.CUSTOMER,
    }) as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockImplementation(async () => ({
      id: RESTAURANT_ID,
      userId: authenticatedRestaurantUser,
      status: 'ACTIVE',
      statusReason: null,
    } as never));
    jest.spyOn(prisma.product, 'findFirst').mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => ({
      id: where?.id || 'product-1',
      restaurantId: RESTAURANT_ID,
    } as never));
    jest.spyOn(prisma.user, 'findFirst').mockResolvedValue(null);
    jest.spyOn(prisma.pushSubscription, 'findMany').mockResolvedValue([] as never);
    jest.spyOn(prisma.fcmToken, 'findMany').mockResolvedValue([] as never);
    jest.spyOn(prisma.restaurantBillingSettlement, 'findMany').mockResolvedValue([] as never);
    jest.spyOn(prisma.region, 'findMany').mockResolvedValue([] as never);
    jest.spyOn(prisma, '$transaction').mockImplementation((queries: unknown[]) =>
      Promise.all(queries)
    );
    jest.spyOn(orderWorkflowService, 'autoAssignDriver').mockResolvedValue({
      success: false,
      driver: null,
      order: null,
    } as any);
    jest.spyOn(prisma.order, 'findUnique').mockImplementation(async ({ where }: { where?: { id?: string } } = {}) => {
      if (where?.id === 'order-1' || where?.id === 'order-10') {
        return {
          supportRestaurantId: null,
          status: OrderStatus.READY,
          driverId: null,
          fulfillmentType: 'DELIVERY',
          restaurant: { hasOwnDelivery: false },
        } as never;
      }
      return null as never;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  async function createToken(payload: { sub: string; phone: string; role: UserRole }) {
    if (payload.role === UserRole.RESTAURANT) authenticatedRestaurantUser = payload.sub;
    return app.jwt.sign({ ...payload, sid: `synthetic-session:${payload.sub}` });
  }

  it('crea pedidos y devuelve el contrato esperado para clientes autenticados', async () => {
    const token = await createToken({
      sub: 'customer-user-1',
      phone: '+5215511111111',
      role: UserRole.CUSTOMER,
    });

    const emitNotificationSpy = jest
      .spyOn(socketService, 'emitNotification')
      .mockImplementation(() => undefined);

    jest.spyOn(orderService, 'createOrderForCustomer').mockResolvedValue({
      order: {
        id: 'order-1',
        orderReference: 'SAD-ORDER-1',
        totalAmount: 245,
        paymentMethod: 'CASH',
        status: OrderStatus.PENDING,
        createdAt: new Date(),
        restaurant: {
          id: RESTAURANT_ID,
          userId: 'restaurant-user-1',
          name: 'Tacos Centro',
          hasOwnDelivery: false,
          deliveryFee: 35,
        },
        customer: {
          id: 'customer-1',
          user: {
            id: 'customer-user-1',
            name: 'Cliente Demo',
            phone: '+5215511111111',
          },
        },
        tracking: [],
        items: [],
        address: {
          id: 'address-1',
        },
      },
      isDuplicate: false,
    } as never);

    const response = await app.inject({
      method: 'POST',
      url: '/pedidos',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        restaurantId: RESTAURANT_ID,
        items: [
          {
            productId: 'product-1',
            quantity: 2,
          },
        ],
        deliveryAddress: {
          street: 'Av. Juarez',
          number: '15',
          neighborhood: 'Centro',
          city: 'CDMX',
          state: 'CDMX',
          zipCode: '06000',
          country: 'MX',
          latitude: 19.4326,
          longitude: -99.1332,
        },
        paymentMethod: 'CASH',
        notes: 'Sin cebolla',
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { id: string; orderReference: string; totalAmount: number; status: OrderStatus };
    }>(response.body);

    expect(response.statusCode).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('order-1');
    expect(body.data.orderReference).toBe('SAD-ORDER-1');
    expect(body.data.totalAmount).toBe(245);
    expect(body.data.status).toBe(OrderStatus.PENDING);
    expect(emitNotificationSpy).toHaveBeenCalledWith(
      expect.anything(),
      'restaurant-user-1',
      'RESTAURANT',
      'order:created',
      expect.objectContaining({
        orderId: 'order-1',
        customerName: 'Cliente Demo',
      }),
      orderMetaMatcher('order-1')
    );
  });

  it('propaga errores de dominio tipados al crear pedidos', async () => {
    const token = await createToken({
      sub: 'customer-user-1',
      phone: '+5215511111111',
      role: UserRole.CUSTOMER,
    });

    jest.spyOn(orderService, 'createOrderForCustomer').mockRejectedValue(
      new AppError(
        409,
        'RESTAURANT_NOT_AVAILABLE',
        'El restaurante no esta disponible para recibir pedidos.'
      )
    );

    const response = await app.inject({
      method: 'POST',
      url: '/pedidos',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        restaurantId: RESTAURANT_ID,
        items: [
          {
            productId: 'product-1',
            quantity: 1,
          },
        ],
        deliveryAddress: {
          street: 'Av. Juarez',
          number: '15',
          neighborhood: 'Centro',
          city: 'CDMX',
          state: 'CDMX',
          zipCode: '06000',
          country: 'MX',
          latitude: 19.4326,
          longitude: -99.1332,
        },
        paymentMethod: 'CASH',
      },
    });

    const body = parseJson<{
      success: boolean;
      error: { code: string; message: string };
    }>(response.body);

    expect(response.statusCode).toBe(409);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('RESTAURANT_NOT_AVAILABLE');
  });

  it('propaga el avance del restaurante al cliente por sockets', async () => {
    const token = await createToken({
      sub: 'restaurant-user-1',
      phone: '+5215533333333',
      role: UserRole.RESTAURANT,
    });

    const emitNotificationSpy = jest
      .spyOn(socketService, 'emitNotification')
      .mockImplementation(() => undefined);

    jest.spyOn(orderWorkflowService, 'updateOrderStatusByRestaurant').mockResolvedValue({
      id: 'order-1',
      status: OrderStatus.CONFIRMED,
      customer: {
        user: {
          id: 'customer-user-1',
          name: 'Cliente Demo',
        },
      },
      restaurant: {
        id: RESTAURANT_ID,
        userId: 'restaurant-user-1',
        name: 'Tacos Centro',
      },
      driver: null,
      tracking: [],
    } as never);

    const response = await app.inject({
      method: 'PATCH',
      url: '/restaurant-panel/pedidos/order-1/aceptar',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { id: string; status: OrderStatus };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('order-1');
    expect(body.data.status).toBe(OrderStatus.CONFIRMED);
    expect(emitNotificationSpy).toHaveBeenCalledWith(
      expect.anything(),
      'customer-user-1',
      'CUSTOMER',
      'order:accepted',
      {
        orderId: 'order-1',
        status: OrderStatus.PREPARING,
      },
      orderMetaMatcher('order-1')
    );
  });

  it('no expone la asignación genérica de repartidor del flujo SaDeL', async () => {
    const token = await createToken({
      sub: 'restaurant-user-1',
      phone: '+5215533333333',
      role: UserRole.RESTAURANT,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/restaurant-panel/pedidos/order-1/asignar-repartidor',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        driverId: 'driver-1',
      },
    });

    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });

  it('no expone el endpoint genérico de entrega de repartidor', async () => {
    const token = await createToken({
      sub: 'driver-user-1',
      phone: '+5215544444444',
      role: UserRole.DRIVER,
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/driver-panel/pedidos/order-1/entregado',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });







  it('permite autenticar a un comensal suspendido pero le bloquea crear pedidos', async () => {
    const token = await createToken({
      sub: 'customer-user-suspended',
      phone: '+5215599999999',
      role: UserRole.CUSTOMER,
    });

    // El middleware deja pasar a SUSPENDED (puede ver su cuenta), pero el
    // guard de creación de pedidos lo bloquea.
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      status: 'SUSPENDED',
      role: UserRole.CUSTOMER,
    } as never);
    jest.spyOn(prisma.customer, 'findUnique').mockResolvedValue({
      id: 'customer-1',
      isSuspendedByDebt: false,
      debtAmount: 0,
      user: {
        status: 'SUSPENDED',
      },
    } as never);

    const response = await app.inject({
      method: 'POST',
      url: '/pedidos',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        restaurantId: RESTAURANT_ID,
        items: [
          {
            productId: 'product-1',
            quantity: 1,
          },
        ],
        deliveryAddress: {
          street: 'Av. Juarez',
          number: '15',
          neighborhood: 'Centro',
          city: 'CDMX',
          state: 'CDMX',
          zipCode: '06000',
          country: 'MX',
          latitude: 19.4326,
          longitude: -99.1332,
        },
        paymentMethod: 'CASH',
      },
    });

    const body = parseJson<{
      success: boolean;
      error: { code: string };
    }>(response.body);

    expect(response.statusCode).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('permite a un comensal suspendido consultar su deuda', async () => {
    const token = await createToken({
      sub: 'customer-user-suspended',
      phone: '+5215599999999',
      role: UserRole.CUSTOMER,
    });

    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'SUSPENDED', role: UserRole.CUSTOMER } as never);
    jest.spyOn(prisma.customer, 'findUnique').mockResolvedValue({
      id: 'customer-1',
      isSuspendedByDebt: true,
      debtAmount: 120,
    } as never);
    jest.spyOn(prisma.customerBillingSettlement, 'findFirst').mockResolvedValue({
      id: 'settlement-1',
      reference: 'REF-1',
      amount: 120,
      status: 'PENDING',
      createdAt: new Date(),
      dueDate: new Date(),
      order: {
        orderReference: 'SAD-ORDER-1',
        totalAmount: 120,
        createdAt: new Date(),
        restaurant: { name: 'Tacos Centro' },
      },
    } as never);

    const response = await app.inject({
      method: 'GET',
      url: '/customer/deuda',
      headers: { authorization: `Bearer ${token}` },
    });

    const body = parseJson<{
      success: boolean;
      data: { hasDebt: boolean; isSuspendedByDebt: boolean; debtAmount: number };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.hasDebt).toBe(true);
    expect(body.data.debtAmount).toBe(120);
    expect(body.data).not.toHaveProperty('settlement.paymentProofUrl');
  });

  it('no registra endpoints de descarga ni envío de comprobantes', async () => {
    const token = await createToken({
      sub: 'customer-user-suspended',
      phone: '+5215599999999',
      role: UserRole.CUSTOMER,
    });
    const download = await app.inject({
      method: 'GET',
      url: '/customer/deuda/settlement-1/comprobante',
      headers: { authorization: `Bearer ${token}` },
    });
    const submit = await app.inject({
      method: 'POST',
      url: '/customer/deuda/pagar',
      headers: { authorization: `Bearer ${token}` },
      payload: { settlementId: 'settlement-1', paymentProofUrl: 'https://example.com/legacy.jpg' },
    });
    expect(download.statusCode).toBe(404);
    expect(submit.statusCode).toBe(404);
  });

  it('no expone el endpoint general de disponibilidad de repartidores', async () => {
    const token = await createToken({
      sub: 'driver-user-suspended',
      phone: '+5215588888888',
      role: UserRole.DRIVER,
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/driver-panel/disponibilidad',
      headers: { authorization: `Bearer ${token}` },
      payload: { availability: DriverAvailability.AVAILABLE },
    });
    const body = parseJson<{ success: boolean; error: { code: string } }>(response.body);
    expect(response.statusCode).toBe(404);
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('FEATURE_NOT_AVAILABLE');
  });

  it('bloquea a un restaurante suspendido para operar pero le permite operaciones de cuenta', async () => {
    const token = await createToken({
      sub: 'restaurant-user-suspended',
      phone: '+5215577777777',
      role: UserRole.RESTAURANT,
    });

    // El user.status del restaurante queda ACTIVE; la suspension vive en
    // restaurant.status y el guard requireRestaurantOperable la hace cumplir.
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: UserRole.RESTAURANT } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-suspended',
      status: 'SUSPENDED',
      statusReason: 'Pago vencido.',
    } as never);

    const deleteResponse = await app.inject({
      method: 'DELETE',
      url: '/restaurant-panel/productos/product-1',
      headers: { authorization: `Bearer ${token}` },
    });

    const deleteBody = parseJson<{
      success: boolean;
      error: { code: string };
    }>(deleteResponse.body);

    expect(deleteResponse.statusCode).toBe(409);
    expect(deleteBody.success).toBe(false);
    expect(deleteBody.error.code).toBe('RESTAURANT_STATUS_BLOCKED');
  });





  it('expone tarifa y métodos en el menú de la identidad única', async () => {
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-1',
      name: 'Tacos Centro',
      description: 'Taqueria abierta todo el dia',
      address: 'Av. Juarez 15',
      latitude: 19.4326,
      longitude: -99.1332,
      region: 'cdmx-centro',
      logo: null,
      coverImage: null,
      status: 'ACTIVE',
      isAcceptingOrders: true,
      isPaused: false,
      serviceFee: 5,
      hasOwnDelivery: false,
      acceptsCash: true,
      acceptsCard: true,
      deliveryFee: null,
      deliveryRadius: null,
      minDeliveryTime: 25,
      maxDeliveryTime: 45,
      contactPhone: '+5215510101010',
      email: 'tacos@example.com',
      operatingHours: [],
      categories: [],
      storeCategories: [],
    } as never);
    jest.spyOn(prisma.region, 'findUnique').mockResolvedValue({
      baseDeliveryFee: 25,
    } as never);

    const response = await app.inject('/menu');
    const detailBody = parseJson<{
      success: boolean;
      data: { id: string; serviceFee: number; effectiveDeliveryFee: number; acceptedPaymentMethods: string[] };
    }>(response.body);
    expect(response.statusCode).toBe(200);
    expect(detailBody.data.id).toBe(RESTAURANT_ID);
    expect(detailBody.data.serviceFee).toBe(5);
    expect(detailBody.data.effectiveDeliveryFee).toBe(25);
    expect(detailBody.data.acceptedPaymentMethods).toEqual(['CASH', 'CREDIT_CARD']);
  });

  it('calcula la tarifa dinámica por distancia para la identidad configurada', async () => {
    jest.spyOn(prisma.region, 'findUnique').mockResolvedValue(null as never);
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-own',
      name: 'Pizza Norte',
      description: 'Pizzas artesanales',
      address: 'Insurgentes 200',
      latitude: 19.4,
      longitude: -99.1,
      region: 'cdmx-norte',
      status: 'ACTIVE',
      logo: null,
      coverImage: null,
      serviceFee: 5,
      hasOwnDelivery: true,
      deliveryFee: 35,
      deliveryRadius: 15,
      deliveryPricingModel: 'distance',
      deliveryBaseRate: 20,
      deliveryPerKmRate: 8,
      deliveryMinFee: 15,
      deliveryMaxFee: 100,
      minDeliveryTime: 20,
      maxDeliveryTime: 40,
      contactPhone: '+5215520202020',
      email: 'pizza@example.com',
      billingCycle: 'WEEKLY',
      platformFeeRate: 0,
      lastBillingSettledAt: null,
      billingContactEmail: 'pizza@example.com',
      createdAt: new Date(),
      updatedAt: new Date(),
      operatingHours: [],
      categories: [],
    } as never);

    const detailResponse = await app.inject({
      method: 'GET',
      url: '/menu?latitude=19.4&longitude=-99.0',
    });

    const detailBody = parseJson<{
      success: boolean;
      data: {
        id: string;
        pricingModel: string;
        effectiveDeliveryFee: number;
        distanceKm: number;
      };
    }>(detailResponse.body);

    expect(detailResponse.statusCode).toBe(200);
    expect(detailBody.data.id).toBe(RESTAURANT_ID);
    expect(detailBody.data.pricingModel).toBe('distance');
    expect(detailBody.data.distanceKm).toBeGreaterThan(1);
    const expectedFee = Math.round((20 + Math.max(0, detailBody.data.distanceKm - 1) * 8) * 100) / 100;
    expect(detailBody.data.effectiveDeliveryFee).toBe(expectedFee);
    expect(detailBody.data.effectiveDeliveryFee).toBeGreaterThan(20);
    expect(detailBody.data.effectiveDeliveryFee).toBeLessThanOrEqual(100);
  });

  it('permite al restaurante guardar portada como data URL', async () => {
    const token = await createToken({
      sub: 'restaurant-user-9',
      phone: '+5215599999999',
      role: UserRole.RESTAURANT,
    });

    const dataUrl = 'data:image/jpeg;base64,ZmFrZS1jb3Zlci1pbWFnZQ==';

    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-9',
      name: 'Burgers Roma',
      status: 'ACTIVE',
    } as never);

    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      status: 'ACTIVE',
      role: UserRole.RESTAURANT,
    } as never);

    const updatedRestaurantMock = {
      id: RESTAURANT_ID,
      userId: 'restaurant-user-9',
      name: 'Burgers Roma',
      description: 'Smash burgers y papas al momento',
      address: 'Colima 101',
      latitude: 19.41,
      longitude: -99.17,
      region: 'cdmx-centro',
      status: 'ACTIVE',
      logo: null,
      coverImage: dataUrl,
      hasOwnDelivery: true,
      deliveryFee: 25,
      minDeliveryTime: 20,
      maxDeliveryTime: 40,
      contactPhone: '+5215599999999',
      email: 'roma@example.com',
      createdAt: new Date(),
      updatedAt: new Date(),
      storeCategories: [],
    };

    const restaurantUpdateSpy = jest.fn().mockResolvedValue(updatedRestaurantMock);
    const restaurantDeleteManySpy = jest.fn().mockResolvedValue({ count: 0 });
    const restaurantFindUniqueSpy = jest.fn().mockResolvedValue(updatedRestaurantMock);

    const transactionSpy = jest.spyOn(prisma, '$transaction').mockImplementation(async (callback) => {
      if (typeof callback === 'function') {
        return callback({
          restaurant: {
            update: restaurantUpdateSpy,
            findUnique: restaurantFindUniqueSpy,
          },
          restaurantStoreCategory: {
            deleteMany: restaurantDeleteManySpy,
          },
        } as never);
      }
      return [] as never;
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/restaurant-panel/perfil',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        coverImage: dataUrl,
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { id: string; coverImage: string };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe(RESTAURANT_ID);
    expect(body.data.coverImage).toBe(dataUrl);
    expect(restaurantUpdateSpy).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: RESTAURANT_ID },
      data: expect.objectContaining({
        coverImage: dataUrl,
        deliveryFee: null,
        pickupOnly: false,
      }),
    }));
  });

  it('permite subir imagenes a traves del endpoint de uploads', async () => {
    const token = await createToken({
      sub: 'restaurant-user-media',
      phone: '+5215500000000',
      role: UserRole.RESTAURANT,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/images',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        kind: 'restaurant-logo',
        source: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        fileName: 'logo.png',
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { url: string; publicId: string; provider: string };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.url).toMatch(/^data:image\/webp;base64,/);
    expect(body.data.provider).toBe('memory');
  });


  it('permite al restaurante eliminar un producto propio', async () => {
    const token = await createToken({
      sub: 'restaurant-user-5',
      phone: '+5215555555555',
      role: UserRole.RESTAURANT,
    });

    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({
      id: RESTAURANT_ID,
      userId: 'restaurant-user-5',
      name: 'Sushi Demo',
      status: 'ACTIVE',
    } as never);

    jest.spyOn(prisma.product, 'findFirst').mockResolvedValue({
      id: 'product-5',
      restaurantId: RESTAURANT_ID,
      name: 'Rollo especial',
    } as never);

    const updateManySpy = jest.spyOn(prisma.product, 'updateMany').mockResolvedValue({ count: 1 } as never);

    const response = await app.inject({
      method: 'DELETE',
      url: '/restaurant-panel/productos/product-5',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { id: string };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('product-5');
    expect(updateManySpy).toHaveBeenCalledWith({
      where: { id: 'product-5', restaurantId: RESTAURANT_ID, deleted: false },
      data: { deleted: true, isAvailable: false },
    });
  });


  it('permite al restaurante aceptar un pedido y notifica a los actores involucrados', async () => {
    const token = await createToken({
      sub: 'restaurant-user-1',
      phone: '+5215533333333',
      role: UserRole.RESTAURANT,
    });

    const emitNotificationSpy = jest
      .spyOn(socketService, 'emitNotification')
      .mockImplementation(() => undefined);

    jest.spyOn(orderWorkflowService, 'updateOrderStatusByRestaurant').mockResolvedValue({
      id: 'order-9',
      status: OrderStatus.CONFIRMED,
      customer: {
        id: 'customer-1',
        user: {
          id: 'customer-user-1',
          name: 'Cliente Demo',
        },
      },
      driver: {
        id: 'driver-1',
        user: {
          id: 'driver-user-1',
          name: 'Luis',
        },
      },
      restaurant: {
        id: RESTAURANT_ID,
        userId: 'restaurant-user-1',
        name: 'Tacos Centro',
      },
      tracking: [],
    } as never);

    const response = await app.inject({
      method: 'PATCH',
      url: '/restaurant-panel/pedidos/order-9/aceptar',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    const body = parseJson<{
      success: boolean;
      data: { id: string; status: OrderStatus };
    }>(response.body);

    expect(response.statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe('order-9');
    expect(body.data.status).toBe(OrderStatus.CONFIRMED);
    expect(emitNotificationSpy).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      'customer-user-1',
      'CUSTOMER',
      'order:accepted',
      {
        orderId: 'order-9',
        status: OrderStatus.PREPARING,
      },
      orderMetaMatcher('order-9')
    );
    expect(emitNotificationSpy).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      'driver-user-1',
      'DRIVER',
      'order:accepted',
      expect.objectContaining({
        orderId: 'order-9',
        status: OrderStatus.PREPARING,
      }),
      orderMetaMatcher('order-9')
    );
  });

  it('mantiene retirada la ruta genérica de asignación aunque haya errores de dominio', async () => {
    const token = await createToken({
      sub: 'restaurant-user-1',
      phone: '+5215533333333',
      role: UserRole.RESTAURANT,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/restaurant-panel/pedidos/order-10/asignar-repartidor',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        driverId: 'driver-1',
      },
    });

    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });

  it('no expone el perfil genérico de repartidor', async () => {
    const token = await createToken({
      sub: 'driver-user-1',
      phone: '+5215544444444',
      role: UserRole.DRIVER,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/driver-panel/perfil',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });

  it('no expone el endpoint genérico para cambiar disponibilidad del repartidor', async () => {
    const token = await createToken({
      sub: 'driver-user-1',
      phone: '+5215544444444',
      role: UserRole.DRIVER,
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/driver-panel/disponibilidad',
      headers: {
        authorization: `Bearer ${token}`,
      },
      payload: {
        availability: DriverAvailability.OFFLINE,
      },
    });

    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });

  it('no expone el endpoint genérico para completar entregas', async () => {
    const token = await createToken({
      sub: 'driver-user-1',
      phone: '+5215544444444',
      role: UserRole.DRIVER,
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/driver-panel/pedidos/order-driver-1/entregado',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    expect(response.statusCode).toBe(404);
    expect(parseJson<{ error: { code: string } }>(response.body).error.code).toBe('FEATURE_NOT_AVAILABLE');
  });
});
