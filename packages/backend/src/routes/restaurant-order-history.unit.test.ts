import { buildApp } from '../app';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { restaurantOrderHistorySelect } from '../services/order-selects';
import { historyQuerySchema, historyWhere } from '../services/restaurant-order-history';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

describe('historial de pedidos del restaurante', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authorization: string;

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
    authorization = `Bearer ${app.jwt.sign({ sub: 'history-owner', role: 'RESTAURANT' })}`;
  });
  beforeEach(() => {
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) => ({ status: 'ACTIVE', role: args?.where?.id === 'history-owner' ? 'RESTAURANT' : 'CUSTOMER' }) as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ id: RESTAURANT_ID, userId: 'history-owner', status: 'ACTIVE' } as never);
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue({ id: RESTAURANT_ID, userId: 'history-owner', status: 'ACTIVE' } as never);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('aplica alcance, filtros, select seguro y paginación estable en servidor', async () => {
    const find = jest.spyOn(prisma.order, 'findMany').mockResolvedValue([{ id: 'one' }] as never);
    const count = jest.spyOn(prisma.order, 'count').mockResolvedValue(51 as never);
    const response = await app.inject({ method: 'GET', url: '/restaurant-panel/historial-pedidos?from=2020-07-01&to=2020-07-02&status=DELIVERED&fulfillment=PICKUP&search=Ana%20Lopez&page=2&limit=25', headers: { authorization } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { items: [{ id: 'one' }], page: 2, limit: 25, total: 51, totalPages: 3 } });
    const args = find.mock.calls[0][0] as any;
    expect(args).toMatchObject({ select: restaurantOrderHistorySelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: 25, take: 25 });
    expect(args.where.AND).toEqual(expect.arrayContaining([
      { OR: [{ restaurant: { userId: 'history-owner' } }, { supportRestaurantId: RESTAURANT_ID }] },
      { status: { in: ['DELIVERED', 'COMPLETED'] } },
      { fulfillmentType: 'PICKUP' },
      { createdAt: { gte: new Date('2020-07-01T05:00:00Z'), lt: new Date('2020-07-03T05:00:00Z') } },
    ]));
    expect(count).toHaveBeenCalledWith({ where: args.where });
    expect(args.where.AND).toHaveLength(6);
    for (const key of ['handoverPin', 'deliveryPin', 'pickupPin', 'handoverPinAttempts', 'lastDriverLatitude']) {
      expect(restaurantOrderHistorySelect).not.toHaveProperty(key);
    }
  });

  it('rechaza consultas inválidas y roles ajenos sin consultar pedidos', async () => {
    const find = jest.spyOn(prisma.order, 'findMany');
    for (const query of ['from=2024-02-30&to=2024-03-01', 'from=2024-01-01&to=2025-01-01', 'from=2024-02-01&to=2024-01-01', 'from=2024-01-01&to=2024-01-02&limit=51', 'from=2024-01-01&to=2024-01-02&page=0', 'from=2024-01-01&to=2024-01-02&status=PICKED_UP', 'from=2024-01-01&to=2024-01-02&search=' + 'x'.repeat(101), '']) {
      const response = await app.inject({ method: 'GET', url: `/restaurant-panel/historial-pedidos?${query}`, headers: { authorization } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_QUERY');
    }
    const customer = `Bearer ${app.jwt.sign({ sub: 'customer', role: 'CUSTOMER' })}`;
    expect((await app.inject({ method: 'GET', url: '/restaurant-panel/historial-pedidos?from=2024-01-01&to=2024-01-02', headers: { authorization: customer } })).statusCode).toBe(403);
    expect(find).not.toHaveBeenCalled();
  });

  it('incluye sólo estados terminales, busca número diario y escapa comodines', () => {
    const query = historyQuerySchema.parse({ from: '1999-01-01', to: '1999-01-01', search: '12' });
    const where = historyWhere(query, 'owner');
    expect(JSON.stringify(where)).toContain('"dailyCounter":12');
    expect(JSON.stringify(where)).toContain('"in":["DELIVERED","COMPLETED","REJECTED","CANCELLED"]');
    expect(JSON.stringify(where)).not.toContain('PICKED_UP');
    expect(JSON.stringify(historyWhere({ ...query, search: '#012' }, 'owner'))).toContain('"dailyCounter":12');
    expect(JSON.stringify(historyWhere({ ...query, search: '%_' }, 'owner'))).toContain('\\\\%\\\\_');
  });
});
