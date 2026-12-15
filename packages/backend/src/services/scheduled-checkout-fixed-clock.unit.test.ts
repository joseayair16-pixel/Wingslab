import type { PrismaClient } from '@prisma/client';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { createOrderForCustomer, finalizeVerifiedCustomerCheckout, reserveCustomerCardCheckout } from './order.service';
import * as payments from './checkout-payment-intent';

// Reloj fijo: lunes 14 de diciembre de 2026, 06:00 en Ciudad de México (UTC-6).
// El restaurante está cerrado a esa hora, pero abre de 07:00 a 23:00 en los
// lunes, así que se puede programar dentro de ese turno.
const NOW = new Date('2026-12-14T12:00:00.000Z');
const IN_HOURS = new Date('2026-12-14T14:00:00.000Z'); // lunes 08:00 CDMX
const OUT_OF_HOURS = new Date('2026-12-15T05:30:00.000Z'); // lunes 23:30 CDMX
const REQUEST_KEY = 'checkout-key-1234567890';
const INTENT_ID = '8148d68d-73eb-4365-b96c-be7d555f7aee';

const operatingHours = [
  {
    id: 'monday-shift', restaurantId: RESTAURANT_ID, dayOfWeek: 1, shiftIndex: 0,
    openTime: '07:00', closeTime: '23:00', isClosed: false, createdAt: NOW, updatedAt: NOW,
  },
];

function cardCheckoutFixture(scheduledDeliveryAt?: string) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    checkoutPaymentIntent: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    order: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _max: { dailyCounter: 0 } }),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'order' }),
    },
    address: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'address-1', locationVerifiedAt: NOW.toISOString(), reference: 'ref',
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    customer: { update: jest.fn().mockResolvedValue({}) },
  };
  const db = {
    customer: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'customer', user: { status: 'ACTIVE' }, isSuspendedByDebt: false, debtAmount: 0,
      }),
    },
    checkoutPaymentIntent: { findUnique: jest.fn().mockResolvedValue(null) },
    restaurant: {
      findUnique: jest.fn().mockResolvedValue({
        id: RESTAURANT_ID, region: 'WingsLab', latitude: 19, longitude: -99,
        status: 'ACTIVE', isAcceptingOrders: true, isPaused: false, acceptsCard: true,
        hasOwnDelivery: true, operatingHours, maxDeliveryTime: 15, user: { id: 'owner' },
      }),
    },
    region: { findUnique: jest.fn().mockResolvedValue(null) },
    product: {
      findMany: jest.fn().mockResolvedValue([{
        id: 'product', name: 'Alitas', price: 100, discountPrice: null,
        optionGroups: [], sellBy: 'UNIT', isAdultOnly: false,
      }]),
    },
    order: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  };
  const input = {
    restaurantId: RESTAURANT_ID,
    fulfillmentType: 'DELIVERY' as const,
    paymentMethod: 'CREDIT_CARD' as const,
    items: [{ productId: 'product', quantity: 1 }],
    deliveryAddress: {
      street: 'Calle 1', number: '1', neighborhood: 'Centro', city: 'Mexicali',
      state: 'BC', zipCode: '21000', country: 'MX', latitude: 19, longitude: -99,
    },
    ...(scheduledDeliveryAt ? { scheduledDeliveryAt } : {}),
  };
  return { db, tx, input };
}

function finalizationFixture(scheduledISO: string, fulfillmentType: 'PICKUP' | 'DELIVERY') {
  const order = { id: 'order-1', createdAt: NOW };
  const intent = {
    customerId: 'customer', restaurantId: RESTAURANT_ID, amountCents: 14000,
    snapshot: {
      fulfillmentType, subtotal: 140, taxAmount: 0, serviceFee: 0, deliveryFee: 0,
      promoDiscountAmount: 0, etaMs: 600000, scheduledDeliveryAt: scheduledISO,
      items: [{
        productId: 'product', quantity: 1, unitPrice: 140, subtotal: 140,
        sellBy: 'UNIT', options: [],
      }],
    },
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    checkoutPaymentIntent: {
      updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(intent),
      findUnique: jest.fn().mockResolvedValue({ state: 'ORDER_CREATED' }),
      update: jest.fn().mockResolvedValue({}),
    },
    order: {
      aggregate: jest.fn().mockResolvedValue({ _max: { dailyCounter: 0 } }),
      create: jest.fn().mockResolvedValue(order),
      findUniqueOrThrow: jest.fn().mockResolvedValue(order),
    },
    customer: { update: jest.fn().mockResolvedValue({}) },
    kitchenOrderOutbox: { create: jest.fn().mockResolvedValue({}) },
  };
  const db = { $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)) } as unknown as PrismaClient;
  return { db, tx, order };
}

beforeEach(() => {
  jest.useFakeTimers({ toFake: ['Date'] });
  jest.setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('reserva con tarjeta y entrega programada (reloj fijo)', () => {
  test('acepta la fecha cuando cae dentro del horario configurado y la guarda en el snapshot', async () => {
    const reserve = jest.spyOn(payments, 'reserveCheckoutPaymentInTransaction')
      .mockResolvedValue({ id: INTENT_ID } as never);
    const { db, input } = cardCheckoutFixture(IN_HOURS.toISOString());

    const intent = await reserveCustomerCardCheckout(
      { prisma: db as unknown as PrismaClient, customerUserId: 'user', input: input as never },
      REQUEST_KEY,
    );

    expect(intent).toMatchObject({ id: INTENT_ID });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve.mock.calls[0][1].snapshot).toMatchObject({
      fulfillmentType: 'DELIVERY',
      scheduledDeliveryAt: IN_HOURS.toISOString(),
      scheduledShiftOpensAt: '2026-12-14T13:00:00.000Z',
    });
  });

  test('persiste la apertura en el pedido en efectivo', async () => {
    const { db, tx, input } = cardCheckoutFixture(IN_HOURS.toISOString());
    await createOrderForCustomer({
      prisma: db as unknown as PrismaClient, customerUserId: 'user',
      input: { ...input, paymentMethod: 'CASH', fulfillmentType: 'PICKUP', locationVerified: true,
        currentLocation: { latitude: 19, longitude: -99, capturedAt: NOW.toISOString() } } as never,
    });
    expect(tx.order.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      scheduledDeliveryAt: IN_HOURS,
      scheduledShiftOpensAt: new Date('2026-12-14T13:00:00.000Z'),
    }) }));
  });

  test('rechaza la fecha fuera del horario de atención sin reservar ni cobrar', async () => {
    const reserve = jest.spyOn(payments, 'reserveCheckoutPaymentInTransaction')
      .mockResolvedValue({ id: INTENT_ID } as never);
    const { db, input } = cardCheckoutFixture(OUT_OF_HOURS.toISOString());

    await expect(reserveCustomerCardCheckout(
      { prisma: db as unknown as PrismaClient, customerUserId: 'user', input: input as never },
      REQUEST_KEY,
    )).rejects.toMatchObject({ code: 'SCHEDULE_OUTSIDE_BUSINESS_HOURS' });

    expect(reserve).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test('rechaza horas anteriores a 30 minutos después de abrir', async () => {
    const reserve = jest.spyOn(payments, 'reserveCheckoutPaymentInTransaction')
      .mockResolvedValue({ id: INTENT_ID } as never);
    const tooEarly = new Date('2026-12-14T13:29:00.000Z'); // lunes, 07:29 CDMX
    const { db, input } = cardCheckoutFixture(tooEarly.toISOString());

    await expect(reserveCustomerCardCheckout(
      { prisma: db as unknown as PrismaClient, customerUserId: 'user', input: input as never },
      REQUEST_KEY,
    )).rejects.toMatchObject({ code: 'SCHEDULE_TOO_CLOSE_TO_OPENING' });

    expect(reserve).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test('acepta una hora exactamente 30 minutos después de abrir', async () => {
    const reserve = jest.spyOn(payments, 'reserveCheckoutPaymentInTransaction')
      .mockResolvedValue({ id: INTENT_ID } as never);
    const firstAllowed = new Date('2026-12-14T13:30:00.000Z'); // lunes, 07:30 CDMX
    const { db, input } = cardCheckoutFixture(firstAllowed.toISOString());

    await expect(reserveCustomerCardCheckout(
      { prisma: db as unknown as PrismaClient, customerUserId: 'user', input: input as never },
      REQUEST_KEY,
    )).resolves.toMatchObject({ id: INTENT_ID });

    expect(reserve).toHaveBeenCalledTimes(1);
  });

  test('rechaza minutos que no caen en intervalos de diez', async () => {
    const reserve = jest.spyOn(payments, 'reserveCheckoutPaymentInTransaction')
      .mockResolvedValue({ id: INTENT_ID } as never);
    const invalidMinute = new Date('2026-12-14T13:35:00.000Z'); // lunes, 07:35 CDMX
    const { db, input } = cardCheckoutFixture(invalidMinute.toISOString());

    await expect(reserveCustomerCardCheckout(
      { prisma: db as unknown as PrismaClient, customerUserId: 'user', input: input as never },
      REQUEST_KEY,
    )).rejects.toMatchObject({ code: 'SCHEDULE_INVALID_MINUTE_INTERVAL' });

    expect(reserve).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe('finalización de un pago acreditado programado (reloj fijo)', () => {
  test.each(['PICKUP', 'DELIVERY'] as const)(
    'conserva la fecha programada en el pedido de %s',
    async (fulfillmentType) => {
      const { db, tx, order } = finalizationFixture(IN_HOURS.toISOString(), fulfillmentType);

      await expect(finalizeVerifiedCustomerCheckout(db, INTENT_ID))
        .resolves.toEqual({ order, isDuplicate: false });

      expect(tx.order.create).toHaveBeenCalledTimes(1);
      expect(tx.order.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          fulfillmentType,
          scheduledDeliveryAt: IN_HOURS,
          estimatedDeliveryTime: IN_HOURS,
          pickupReadyAt: fulfillmentType === 'PICKUP' ? IN_HOURS : null,
          pickupPin: fulfillmentType === 'PICKUP' ? expect.stringMatching(/^\d{4}$/) : null,
        }),
      }));
      expect(tx.kitchenOrderOutbox.create).toHaveBeenCalledTimes(1);
    },
  );

  test('un pago acreditado después de la hora acordada queda en MANUAL_REVIEW sin crear pedido', async () => {
    const late = new Date(NOW.getTime() - 60_000).toISOString();
    const { db, tx } = finalizationFixture(late, 'DELIVERY');

    await expect(finalizeVerifiedCustomerCheckout(db, INTENT_ID))
      .rejects.toMatchObject({ code: 'CHECKOUT_SCHEDULE_EXPIRED' });

    expect(tx.checkoutPaymentIntent.update).toHaveBeenCalledWith({
      where: { id: INTENT_ID },
      data: { state: 'MANUAL_REVIEW', declineReason: 'SCHEDULED_TIME_ELAPSED' },
    });
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(tx.kitchenOrderOutbox.create).not.toHaveBeenCalled();
    expect(tx.customer.update).not.toHaveBeenCalled();
  });
});
