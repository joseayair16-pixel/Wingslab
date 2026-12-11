process.env.WINGSLAB_CHECKOUT_SANDBOX_ROUTES = 'true';
process.env.WINGSLAB_CHECKOUT_RESERVATION_SWEEP = 'true';
process.env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN = 'TEST-configured-for-tests';

import { FastifyInstance } from 'fastify';
import { UserRole } from '@prisma/client';
import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as provider from '../services/mercado-pago-customer';
import * as removals from '../services/saved-card-removal.service';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

const card = (id: string, lastFour: string) => ({
  id,
  last_four_digits: lastFour,
  expiration_month: 12,
  expiration_year: 2030,
  payment_method: { id: 'visa', name: 'Visa', payment_type_id: 'credit_card' as const },
});

describe('Saved card removal', () => {
  let app: FastifyInstance;
  const headers = () => ({ authorization: `Bearer ${app.jwt.sign({ sub: 'customer-user', role: UserRole.CUSTOMER, phone: '5500000010' })}` });

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
  });
  beforeEach(() => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: 'CUSTOMER' } as never);
    jest.spyOn(prisma.customer, 'findUnique').mockResolvedValue({ id: 'customer', mercadoPagoCustomerId: 'mp-1' } as never);
    jest.spyOn(prisma.removedSavedCard, 'findMany').mockResolvedValue([]);
    jest.spyOn(prisma.removedSavedCard, 'findUnique').mockResolvedValue(null);
    jest.spyOn(prisma.removedSavedCard, 'upsert').mockResolvedValue({ providerDeleted: false } as never);
    jest.spyOn(prisma.removedSavedCard, 'deleteMany').mockResolvedValue({ count: 1 } as never);
    jest.spyOn(provider, 'listMercadoPagoCards').mockResolvedValue([card('card-1', '1111'), card('card-2', '2222')]);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('hides cards the customer already removed', async () => {
    const spy = jest.spyOn(removals, 'listRemovedSavedCardIds');
    jest.spyOn(prisma.removedSavedCard, 'findMany').mockResolvedValue([{ cardId: 'card-1' }] as never);
    const response = await app.inject({ url: '/me/payment-methods/cards', headers: headers() });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.map((item: { id: string }) => item.id)).toEqual(['card-2']);
    expect(spy).toHaveBeenCalledWith(prisma, 'customer');
  });

  it('deletes at the provider and drops any local record when it works', async () => {
    const del = jest.spyOn(provider, 'deleteMercadoPagoCard').mockResolvedValue(undefined);
    const response = await app.inject({ method: 'DELETE', url: '/me/payment-methods/cards/card-1', headers: headers() });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ deleted: true, providerDeleted: true });
    expect(del).toHaveBeenCalledWith('TEST-configured-for-tests', 'mp-1', 'card-1');
    expect(prisma.removedSavedCard.deleteMany).toHaveBeenCalledWith({ where: { customerId: 'customer', cardId: 'card-1' } });
  });

  it('keeps the removal locally when the provider refuses to delete', async () => {
    jest.spyOn(provider, 'deleteMercadoPagoCard')
      .mockRejectedValue(new provider.MercadoPagoCustomerHttpError(401, 'unauthorized'));
    const response = await app.inject({ method: 'DELETE', url: '/me/payment-methods/cards/card-1', headers: headers() });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ deleted: true, providerDeleted: false });
    expect(prisma.removedSavedCard.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId_cardId: { customerId: 'customer', cardId: 'card-1' } },
      create: { customerId: 'customer', cardId: 'card-1', providerDeleted: false },
    }));
  });

  it('does not hide a card when the provider fails for another reason', async () => {
    jest.spyOn(provider, 'deleteMercadoPagoCard')
      .mockRejectedValue(new provider.MercadoPagoCustomerHttpError(500));
    const response = await app.inject({ method: 'DELETE', url: '/me/payment-methods/cards/card-1', headers: headers() });
    expect(response.statusCode).toBe(502);
    expect(prisma.removedSavedCard.upsert).not.toHaveBeenCalled();
  });

  it('rejects removing a card that does not belong to the linked vault', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/me/payment-methods/cards/other-card', headers: headers() });
    expect(response.statusCode).toBe(404);
    expect(prisma.removedSavedCard.upsert).not.toHaveBeenCalled();
  });
});
