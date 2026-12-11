import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { prisma } from '../config/database';
import { countDriverConfirmationsToday } from '../services/delivery-confirmation-audit.service';
import { registerDriverDeliveryCountRoutes } from './driver-delivery-count.routes';
import { validateDriverAccountSession } from '../services/driver-account-session.service';

jest.mock('../config/database', () => ({ prisma: { $queryRaw: jest.fn() } }));
jest.mock('../services/delivery-confirmation-audit.service', () => ({ countDriverConfirmationsToday: jest.fn() }));
jest.mock('./driver-delivery-account.interlock', () => ({ accountDeliverySecurityInterlockSatisfied: () => true }));
jest.mock('../services/driver-account-session.service', () => ({ validateDriverAccountSession: jest.fn() }));

describe('conteo de cuenta', () => {
  const previous = { ...process.env };
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    Object.assign(process.env, { WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1', WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1', WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1' });
    jest.resetAllMocks();
    jest.mocked(validateDriverAccountSession).mockResolvedValue(true);
    app = Fastify();
    await app.register(jwt, { secret: 'only-for-count-unit-tests' });
    await registerDriverDeliveryCountRoutes(app);
  });
  afterEach(async () => {
    await app.close();
    for (const key of ['WINGSLAB_DRIVER_DELIVERY_API_ENABLED', 'WINGSLAB_QR_CLAIM_BEARER_PROTECTION', 'WINGSLAB_QR_CLAIM_MIGRATION_ENABLED']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  const url = '/wingslab/driver/delivery/count-today';
  const auth = (app: ReturnType<typeof Fastify>, payload: object) => ({ authorization: `Bearer ${app.jwt.sign(payload)}` });
  const driver = { sub: 'driver', role: 'DRIVER', scope: 'wingslab-driver-account' };
  it('resumen devuelve el período solicitado y consulta únicamente auditoría propia', async () => {
    for (const period of ['day', 'week', 'month']) {
      const start = new Date('2026-12-07T06:00:00Z');
      const end = new Date('2026-12-08T06:00:00Z');
      jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
        .mockResolvedValueOnce([{ id: 'id' }] as never)
        .mockResolvedValueOnce([{ count: 2n, start, end }] as never);
      const response = await app.inject({ url: `/wingslab/driver/delivery/history/summary?period=${period}`, headers: auth(app, driver) });
      expect(response.statusCode).toBe(200);
      expect(response.json().data).toEqual({ period, count: 2, start: start.toISOString(), end: end.toISOString() });
      expect(response.headers['cache-control']).toBe('no-store');
      const call = jest.mocked(prisma.$queryRaw).mock.calls.at(-1)!;
      const sql = Array.from(call[0] as unknown as string[]).join('?');
      expect(sql).toContain('America/Mexico_City');
      expect(sql).toContain(`a."actorType" = 'AUTHENTICATED_DRIVER'`);
      expect(sql).toContain('a."confirmedAt" >= b.start AND a."confirmedAt" < b."end"');
      expect(sql).toContain('LEFT JOIN "DeliveryConfirmationAudit"');
      expect(call).toContain('driver');
      expect(call).toContain(period);
    }
  });
  it('resumen rechaza parámetros inválidos y credenciales o sesiones inválidas', async () => {
    const url = '/wingslab/driver/delivery/history/summary';
    for (const query of ['', '?period=year', '?period=day&actorUserId=other', '?period=day&period=week']) {
      expect((await app.inject({ url: url + query, headers: auth(app, driver) })).statusCode).toBe(400);
    }
    expect((await app.inject({ url: `${url}?period=day` })).statusCode).toBe(401);
    expect((await app.inject({ url: `${url}?period=day`, headers: auth(app, { ...driver, scope: 'other' }) })).statusCode).toBe(401);
    jest.mocked(validateDriverAccountSession).mockResolvedValue(false);
    expect((await app.inject({ url: `${url}?period=day`, headers: auth(app, driver) })).statusCode).toBe(401);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('resumen falla cerrado si falta migración o cuenta activa', async () => {
    const url = '/wingslab/driver/delivery/history/summary?period=week';
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never)
      .mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([] as never);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(503);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(401);
  });
  it('rechaza sesiones revocadas', async () => {
    jest.mocked(validateDriverAccountSession).mockResolvedValue(false);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(401);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('exige firma, rol y scope antes de acceder a datos', async () => {
    for (const payload of [{ ...driver, role: 'RESTAURANT' }, { ...driver, scope: 'other' }, { ...driver, sub: '' }]) {
      expect((await app.inject({ url, headers: auth(app, payload) })).statusCode).toBe(401);
    }
    expect((await app.inject({ url, headers: { authorization: 'Bearer invalid' } })).statusCode).toBe(401);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('valida migraciones y cuenta activa antes de contar solo el subject firmado', async () => {
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([{ id: 'id' }] as never);
    jest.mocked(countDriverConfirmationsToday).mockResolvedValue(3);
    const response = await app.inject({ url: `${url}?actorUserId=other`, headers: auth(app, driver) });
    expect(response.json()).toEqual({ success: true, data: { count: 3 } });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(countDriverConfirmationsToday).toHaveBeenCalledWith(prisma, expect.objectContaining({ actorUserId: 'driver', timeZone: 'America/Mexico_City' }));
  });
  it('falla cerrado si faltan migraciones o la cuenta está inactiva', async () => {
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never).mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([] as never);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(503);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(401);
    expect(countDriverConfirmationsToday).not.toHaveBeenCalled();
  });

  it('historial pagina auditoría propia sin devolver campos adicionales', async () => {
    const at = new Date('2026-12-01T12:00:00Z');
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
      .mockResolvedValueOnce([{ id: 'driver-id' }] as never)
      .mockResolvedValueOnce([{ orderId: 'a', orderReference: 'A', dailyCounter: 1, confirmedAt: at },
        { orderId: 'b', orderReference: 'B', dailyCounter: 2, confirmedAt: at }] as never);
    const response = await app.inject({ url: '/wingslab/driver/delivery/history?limit=1&cursor=previous', headers: auth(app, driver) });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().data).toEqual({ items: [{ orderId: 'a', orderReference: 'A', dailyCounter: 1, confirmedAt: at.toISOString() }], nextCursor: 'a' });
    const [sql] = jest.mocked(prisma.$queryRaw).mock.calls[2] as unknown as [{ text: string; values: unknown[] }];
    const { text, values } = sql;
    expect(text).toContain(`a."actorType" = 'AUTHENTICATED_DRIVER'`);
    expect(text).toContain(`c."actorUserId" =`);
    expect(text).toContain(`ORDER BY a."confirmedAt" DESC, a."orderId" DESC`);
    expect(values).toContain('driver');
    expect(values).toContain('previous');
    expect(values).toContain(2);
    expect(text).not.toMatch(/phone|address|token|customer/i);
  });
  it('la primera página omite el predicado de cursor y las siguientes usan límite por tupla', async () => {
    const url = '/wingslab/driver/delivery/history';
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
      .mockResolvedValueOnce([{ id: 'id' }] as never).mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([{ id: 'id' }] as never)
      .mockResolvedValueOnce([] as never);
    await app.inject({ url, headers: auth(app, driver) });
    await app.inject({ url: `${url}?cursor=other-driver-order`, headers: auth(app, driver) });
    const first = jest.mocked(prisma.$queryRaw).mock.calls[2][0] as unknown as { text: string; values: unknown[] };
    const next = jest.mocked(prisma.$queryRaw).mock.calls[5][0] as unknown as { text: string; values: unknown[] };
    expect(first.text).not.toContain('SELECT c."confirmedAt"');
    expect(first.values).toContain(21);
    expect(next.text).toContain('(a."confirmedAt", a."orderId") <');
    expect(next.text).toContain('c."restaurantId" =');
    expect(next.text).toContain('c."actorUserId" =');
    expect(next.text).toContain(`c."actorType" = 'AUTHENTICATED_DRIVER'`);
    expect(next.text).not.toMatch(/IS NULL OR/);
    expect(next.values).toContain('other-driver-order');
  });
  it('historial rechaza parámetros ajenos y límites inválidos antes de consultar', async () => {
    for (const query of ['limit=0', 'limit=51', 'limit=1.5', 'limit=01', 'actorUserId=other', 'cursor=']) {
      expect((await app.inject({ url: `/wingslab/driver/delivery/history?${query}`, headers: auth(app, driver) })).statusCode).toBe(400);
    }
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('historial falla cerrado ante sesión revocada, migración ausente o cuenta inactiva', async () => {
    const url = '/wingslab/driver/delivery/history';
    jest.mocked(validateDriverAccountSession).mockResolvedValueOnce(false).mockResolvedValue(true);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(401);
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never)
      .mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([] as never);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(503);
    expect((await app.inject({ url, headers: auth(app, driver) })).statusCode).toBe(401);
    expect(jest.mocked(prisma.$queryRaw)).toHaveBeenCalledTimes(3);
  });
  it('historial exige firma, rol y scope', async () => {
    for (const payload of [{ ...driver, role: 'RESTAURANT' }, { ...driver, scope: 'other' }, { ...driver, sub: '' }]) {
      expect((await app.inject({ url: '/wingslab/driver/delivery/history', headers: auth(app, payload) })).statusCode).toBe(401);
    }
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('historial devuelve cursor nulo al terminar y falla cerrado ante error de consulta', async () => {
    const url = '/wingslab/driver/delivery/history';
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
      .mockResolvedValueOnce([{ id: 'id' }] as never).mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([{ id: 'id' }] as never)
      .mockRejectedValueOnce(new Error('database error'));
    expect((await app.inject({ url, headers: auth(app, driver) })).json().data).toEqual({ items: [], nextCursor: null });
    const failure = await app.inject({ url, headers: auth(app, driver) });
    expect(failure.statusCode).toBe(503);
    expect(failure.body).not.toContain('database error');
  });
  it('historial permanece oculto si el interlock de configuración está cerrado', async () => {
    process.env.WINGSLAB_DRIVER_DELIVERY_API_ENABLED = '0';
    const closed = Fastify();
    await closed.register(jwt, { secret: 'only-for-count-unit-tests' });
    await registerDriverDeliveryCountRoutes(closed);
    const response = await closed.inject({ url: '/wingslab/driver/delivery/history', headers: auth(closed, driver) });
    expect(response.statusCode).toBe(404);
    expect((await closed.inject({ url: '/wingslab/driver/delivery/history/summary?period=day', headers: auth(closed, driver) })).statusCode).toBe(404);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    await closed.close();
  });
});
