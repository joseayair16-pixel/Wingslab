import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as redisConfig from '../config/redis';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

describe('contrato recuperable de revisión', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authorization: string;
  let zrange: jest.Mock;
  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: true, enableJobs: false });
    authorization = `Bearer ${app.jwt.sign({ sub: 'owner', role: 'RESTAURANT' })}`;
  });
  beforeEach(() => {
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ id: 'r', userId: 'owner', status: 'ACTIVE' } as never);
    zrange = jest.fn().mockResolvedValue(['normal', 'scheduled']);
    jest.spyOn(redisConfig, 'getRedis').mockReturnValue({ zrange } as never);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('expone posiciones reales, no libera el programado ausente y oculta cola ajena', async () => {
    jest.spyOn(prisma.order, 'findMany').mockResolvedValueOnce([
      { id: 'normal', restaurantId: 'r', status: 'PENDING' },
      { id: 'scheduled', restaurantId: 'r', status: 'PENDING' },
      { id: 'waiting', restaurantId: 'r', status: 'PENDING' },
      { id: 'other', restaurantId: 'other', status: 'PENDING' },
    ] as never).mockResolvedValueOnce([{ id: 'normal' }, { id: 'scheduled' }] as never);
    const res = await app.inject({ method: 'GET', url: '/restaurant-panel/pedidos?status=PENDING', headers: { authorization } });
    const body = res.json();
    expect(body.reviewQueue).toEqual({ available: true, headOrderId: 'normal' });
    expect(body.data.map((o: any) => o.reviewQueue)).toEqual([
      { queued: true, position: 1, eligible: true },
      { queued: true, position: 2, eligible: false },
      { queued: false, position: null, eligible: false },
      { queued: false, position: null, eligible: false },
    ]);
  });

  it('mantiene lista visible y responde desconocido al fallar Redis', async () => {
    zrange.mockRejectedValue(new Error('offline'));
    jest.spyOn(prisma.order, 'findMany').mockResolvedValue([{ id: 'o', restaurantId: 'r', status: 'PENDING' }] as never);
    const res = await app.inject({ method: 'GET', url: '/restaurant-panel/pedidos?status=PENDING', headers: { authorization } });
    expect(res.json()).toMatchObject({ reviewQueue: { available: false, headOrderId: null }, data: [{ reviewQueue: { queued: null, position: null, eligible: null } }] });
  });

  it('proyecta revisión manual sin ocultar pendientes antiguos ni alterar la cola', async () => {
    zrange.mockResolvedValue([]);
    jest.spyOn(prisma.order, 'findMany').mockResolvedValue([
      { id: 'legacy', restaurantId: 'r', status: 'PENDING', scheduledDeliveryAt: new Date('2020-01-01'), scheduledShiftOpensAt: null },
    ] as never);
    jest.spyOn(prisma.orderTracking, 'findMany').mockResolvedValue([] as never);
    const res = await app.inject({ method: 'GET', url: '/restaurant-panel/pedidos?status=PENDING', headers: { authorization } });
    expect(res.json()).toMatchObject({ data: [{ id: 'legacy', scheduledReview: 'OPENING_UNKNOWN', reviewQueue: { queued: false, eligible: false } }] });
    expect(res.json().data[0]).not.toHaveProperty('scheduledShiftOpensAt');
  });

  it('ignora miembros cancelados obsoletos al elegir la cabeza', async () => {
    zrange.mockResolvedValue(['cancelled', 'normal']);
    jest.spyOn(prisma.order, 'findMany')
      .mockResolvedValueOnce([{ id: 'normal', restaurantId: 'r', status: 'PENDING' }] as never)
      .mockResolvedValueOnce([{ id: 'normal' }] as never);
    const res = await app.inject({ method: 'GET', url: '/restaurant-panel/pedidos?status=PENDING', headers: { authorization } });
    expect(res.json()).toMatchObject({ reviewQueue: { available: true, headOrderId: 'normal' }, data: [{ reviewQueue: { queued: true, position: 1, eligible: true } }] });
  });

  it('solo inicia la cabeza, es idempotente y falla cerrado con Redis caído', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const tracking = {
      findFirst: jest.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ createdAt }),
      create: jest.fn(async ({ data }: any) => ({ createdAt: data.createdAt })),
    };
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
      order: {
        findFirst: jest.fn().mockResolvedValue({ restaurantId: 'r', createdAt }),
        findMany: jest.fn().mockResolvedValue([{ id: 'normal' }, { id: 'scheduled' }]),
      },
      orderTracking: tracking,
    };
    jest.spyOn(prisma, '$transaction').mockImplementation((async (fn: any) => fn(tx)) as never);
    const request = (id: string) => app.inject({ method: 'POST', url: `/restaurant-panel/pedidos/${id}/iniciar-revision`, headers: { authorization } });
    expect((await request('scheduled')).statusCode).toBe(409);
    const res = await request('normal');
    expect(res.statusCode).toBe(200);
    expect(res.json().data.expiresAt).toBe(new Date('2026-01-01T00:05:00Z').getTime());
    expect(tracking.create).toHaveBeenCalledTimes(1);
    expect(tracking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ createdAt }),
      select: { createdAt: true },
    });
    const repeat = await request('normal');
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json().data.expiresAt).toBe(new Date('2026-01-01T00:05:00Z').getTime());
    expect(tracking.create).toHaveBeenCalledTimes(1);
    zrange.mockRejectedValue(new Error('offline'));
    expect((await request('normal')).json().error.code).toBe('REVIEW_QUEUE_UNAVAILABLE');
  });

  it('ancla la ventana al momento en que el pedido llegó a la cabeza', async () => {
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const activeSince = new Date('2026-01-01T00:01:00Z').getTime();
    zrange.mockResolvedValue(['normal']);
    const tracking = {
      findFirst: jest.fn().mockResolvedValueOnce(null),
      create: jest.fn(async ({ data }: any) => ({ createdAt: data.createdAt })),
    };
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(),
      order: {
        findFirst: jest.fn().mockResolvedValue({ restaurantId: 'r', createdAt }),
        findMany: jest.fn().mockResolvedValue([{ id: 'normal' }]),
      },
      orderTracking: tracking,
    };
    jest.spyOn(prisma, '$transaction').mockImplementation((async (fn: any) => fn(tx)) as never);
    (redisConfig.getRedis as jest.Mock).mockReturnValue({
      zrange,
      get: jest.fn().mockResolvedValue(String(activeSince)),
    } as never);
    const res = await app.inject({
      method: 'POST',
      url: '/restaurant-panel/pedidos/normal/iniciar-revision',
      headers: { authorization },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.expiresAt).toBe(activeSince + 5 * 60_000);
  });
});
