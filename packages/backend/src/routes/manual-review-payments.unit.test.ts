import { UserRole } from '@prisma/client';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as manualReview from '../services/checkout-manual-review';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

const INTENT_ID = '8148d68d-73eb-4365-b96c-be7d555f7aee';
const URL = `/restaurant-panel/pagos-en-revision/${INTENT_ID}/resolver`;

describe('bandeja HTTP de pagos acreditados en revisión manual', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: UserRole.RESTAURANT } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({
      id: 'restaurant-1', userId: 'owner', status: 'ACTIVE', statusReason: null,
    } as never);
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  async function token(role: UserRole = UserRole.RESTAURANT) {
    return app.jwt.sign({ sub: 'owner', phone: '+5215599999999', role });
  }

  it('lista solo los pagos en revisión del restaurante autenticado', async () => {
    const findMany = jest.spyOn(prisma.checkoutPaymentIntent, 'findMany').mockResolvedValue([
      { id: INTENT_ID, amountCents: 14000, customerId: 'customer', providerOrderId: 'provider', declineReason: 'SCHEDULED_TIME_ELAPSED', createdAt: new Date() },
    ] as never);

    const response = await app.inject({
      method: 'GET',
      url: '/restaurant-panel/pagos-en-revision',
      headers: { authorization: `Bearer ${await token()}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, data: [{ intentId: INTENT_ID }] });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ restaurantId: 'restaurant-1', state: 'MANUAL_REVIEW' }),
    }));
  });

  it('devuelve la primera página keyset con cursor y scope del restaurante autenticado', async () => {
    const listPage = jest.spyOn(manualReview, 'listManualReviewPaymentsPage').mockResolvedValue({
      status: 'ok',
      items: [{ intentId: INTENT_ID, amountCents: 14000, declineReason: null, createdAt: new Date() }],
      nextCursor: 'opaque-next',
      total: null,
    });
    const response = await app.inject({
      method: 'GET',
      url: '/restaurant-panel/pagos-en-revision?limit=25',
      headers: { authorization: `Bearer ${await token()}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      data: { items: [{ intentId: INTENT_ID }], nextCursor: 'opaque-next' },
    });
    expect(response.json().data.items[0]).not.toHaveProperty('customerId');
    expect(response.json().data.items[0]).not.toHaveProperty('providerOrderId');
    expect(listPage).toHaveBeenCalledWith(prisma, 'restaurant-1', {
      limit: 25, cursor: undefined, offset: undefined,
    });
  });

  it('rechaza a un usuario que no es personal del restaurante', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: UserRole.CUSTOMER } as never);
    const resolve = jest.spyOn(manualReview, 'resolveManualReviewPayment');

    const response = await app.inject({
      method: 'POST',
      url: URL,
      headers: { authorization: `Bearer ${await token(UserRole.CUSTOMER)}` },
      payload: { decision: 'refund' },
    });

    expect(response.statusCode).toBe(403);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('resuelve con la decisión del personal autorizado y reporta si ya estaba resuelto', async () => {
    const resolve = jest.spyOn(manualReview, 'resolveManualReviewPayment').mockResolvedValue({
      status: 'already_resolved', intentId: INTENT_ID, decision: 'refund', outboxId: 'outbox-1',
    });

    const response = await app.inject({
      method: 'POST',
      url: URL,
      headers: { authorization: `Bearer ${await token()}` },
      payload: { decision: 'refund', note: 'Fuera de horario' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true, alreadyResolved: true, data: { status: 'already_resolved', outboxId: 'outbox-1' },
    });
    expect(resolve).toHaveBeenCalledWith(prisma, expect.objectContaining({
      intentId: INTENT_ID, restaurantId: 'restaurant-1', decision: 'refund', actorUserId: 'owner',
      note: 'Fuera de horario',
    }));
  });

  it('un conflicto de decisión responde 409 sin mutar y una decisión inválida responde 400', async () => {
    jest.spyOn(manualReview, 'resolveManualReviewPayment').mockResolvedValue({
      status: 'conflict', intentId: INTENT_ID, currentDecision: 'MARK_RESOLVED',
    });
    const headers = { authorization: `Bearer ${await token()}` };

    const conflict = await app.inject({ method: 'POST', url: URL, headers, payload: { decision: 'refund' } });
    expect(conflict.statusCode).toBe(409);

    const invalid = await app.inject({ method: 'POST', url: URL, headers, payload: { decision: 'charge' } });
    expect(invalid.statusCode).toBe(400);
    expect(manualReview.resolveManualReviewPayment).toHaveBeenCalledTimes(1);
  });
});
