import bcrypt from 'bcryptjs';
import { buildApp } from '../app';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import * as redis from '../config/redis';
import * as sessions from '../services/driver-account-session.service';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: jest.fn().mockResolvedValue(true),
}));

describe('cuentas de repartidor WingsLab', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: string;
  const restaurant = { id: RESTAURANT_ID, userId: 'driver-test-owner', region: 'test', status: 'ACTIVE' };
  const email = 'driver-test@example.com';
  const phone = '5512345678';
  const plain = 'contraseña segura 123';

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
    owner = `Bearer ${app.jwt.sign({ sub: 'driver-test-owner', role: 'RESTAURANT' })}`;
  });
  beforeEach(() => {
    const counts = new Map<string, { count: number; expires: number }>();
    const evalMock = jest.fn(async (_script: string, _n: number, key: string) => {
      const now = Date.now();
      let entry = counts.get(key);
      if (!entry || entry.expires <= now) entry = { count: 0, expires: now + 900_000 };
      entry.count++;
      counts.set(key, entry);
      return entry.count;
    });
    jest.spyOn(redis, 'getRedis').mockReturnValue({ eval: evalMock } as any);
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) => ({ status: 'ACTIVE', role: args?.where?.id === 'driver-test-owner' ? 'RESTAURANT' : 'CUSTOMER' }) as never);
    jest.spyOn(prisma.user, 'findFirst').mockResolvedValue(null);
    jest.spyOn(prisma.user, 'findMany').mockResolvedValue([]);
    jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue(restaurant as never);
    jest.spyOn(prisma.restaurant, 'findFirst').mockResolvedValue(restaurant as never);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('crea con contraseña derivada y correo explícito, sin devolver credenciales', async () => {
    const create = jest.spyOn(prisma.user, 'create').mockResolvedValue({ driver: { id: 'd1' } } as never);
    const response = await app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner },
      payload: { name: 'Repartidor', phone: '5512345678', email: 'Driver-Test@Example.com', password: plain } });
    expect(response.statusCode).toBe(201);
    const data = (create.mock.calls[0][0] as any).data;
    expect(data.email).toBe(email);
    expect(data.driver.create.restaurantId).toBe(RESTAURANT_ID);
    expect(await bcrypt.compare(plain, data.password)).toBe(true);
    expect(response.body).not.toContain(plain);
    expect(response.body).not.toContain(data.password);
  });

  it('crea sin correo y niega a otros roles', async () => {
    const create = jest.spyOn(prisma.user, 'create').mockResolvedValue({ driver: { id: 'd1' } } as never);
    const payload = { name: 'Repartidor', phone: '5512345678', password: plain };
    expect((await app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner }, payload })).statusCode).toBe(201);
    expect((create.mock.calls[0][0] as any).data.email).toBeNull();
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { OR: [{ role: 'DRIVER', OR: [{ phone }, { phoneNormalized: phone }] }] }, select: { id: true } });
    const customer = app.jwt.sign({ sub: 'customer', role: 'CUSTOMER' });
    expect((await app.inject({ method: 'GET', url: '/wingslab/restaurant/drivers', headers: { authorization: `Bearer ${customer}` } })).statusCode).toBe(403);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('acepta cinco caracteres y rechaza cuatro o más de 72 bytes', async () => {
    const create = jest.spyOn(prisma.user, 'create').mockResolvedValue({ driver: { id: 'd1' } } as never);
    const payload = { name: 'Repartidor', phone };
    const send = (password: string) => app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner }, payload: { ...payload, password } });
    expect((await send('abcd')).statusCode).toBe(400);
    expect((await send('a'.repeat(73))).statusCode).toBe(400);
    expect((await send('abcde')).statusCode).toBe(201);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('rechaza teléfono duplicado sin correo y correo opcional inválido', async () => {
    const create = jest.spyOn(prisma.user, 'create');
    jest.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'existing' } as never);
    const payload = { name: 'Repartidor', phone, password: plain };
    expect((await app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner }, payload })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner }, payload: { ...payload, email: 'inválido' } })).statusCode).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('no desactiva perfiles ajenos', async () => {
    const find = jest.spyOn(prisma.driver, 'findFirst').mockResolvedValue(null);
    const transaction = jest.spyOn(prisma, '$transaction');
    const response = await app.inject({ method: 'DELETE', url: '/wingslab/restaurant/drivers/other', headers: { authorization: owner } });
    expect(response.statusCode).toBe(404);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'other', restaurantId: RESTAURANT_ID } }));
    expect(transaction).not.toHaveBeenCalled();
  });

  it('consulta solo entregas confirmadas por la cuenta del repartidor y pagina', async () => {
    jest.spyOn(prisma.driver, 'findFirst').mockResolvedValue({ userId: 'driver-user' } as never);
    const find = jest.spyOn(prisma.deliveryConfirmationAudit, 'findMany').mockResolvedValue(
      Array.from({ length: 21 }, (_, i) => ({
        orderId: `order-${i}`, confirmedAt: new Date('2026-01-01T00:00:00Z'),
        order: { orderReference: `ref-${i}`, dailyCounter: i },
      })) as never,
    );
    const response = await app.inject({ method: 'GET', url: '/wingslab/restaurant/drivers/d1/deliveries', headers: { authorization: owner } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json().data.deliveries).toHaveLength(20);
    expect(response.json().data.nextCursor).toBe('order-19');
    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      where: { restaurantId: RESTAURANT_ID, actorUserId: 'driver-user', actorType: 'AUTHENTICATED_DRIVER',
        order: { restaurantId: RESTAURANT_ID, status: 'DELIVERED' } },
      take: 21,
    }));
    jest.spyOn(prisma.deliveryConfirmationAudit, 'findFirst').mockResolvedValue({ orderId: 'order-19' } as never);
    expect((await app.inject({ method: 'GET', url: '/wingslab/restaurant/drivers/d1/deliveries?cursor=order-19', headers: { authorization: owner } })).statusCode).toBe(200);
    expect(find).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: { orderId: 'order-19' }, skip: 1 }));
  });

  it('protege el historial y rechaza cursores o repartidores ajenos', async () => {
    const driver = jest.spyOn(prisma.driver, 'findFirst').mockResolvedValue(null);
    const find = jest.spyOn(prisma.deliveryConfirmationAudit, 'findMany');
    const url = '/wingslab/restaurant/drivers/other/deliveries';
    const customer = `Bearer ${app.jwt.sign({ sub: 'customer', role: 'CUSTOMER' })}`;
    expect((await app.inject({ method: 'GET', url, headers: { authorization: customer } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url, headers: { authorization: owner } })).statusCode).toBe(404);
    expect(driver).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ restaurantId: RESTAURANT_ID }) }));
    driver.mockResolvedValue({ userId: 'driver-user' } as never);
    jest.spyOn(prisma.deliveryConfirmationAudit, 'findFirst').mockResolvedValue(null);
    expect((await app.inject({ method: 'GET', url: `${url}?cursor=another-driver-order`, headers: { authorization: owner } })).statusCode).toBe(400);
    expect(find).not.toHaveBeenCalled();
  });

  it('edita datos propios sin modificar estado, contraseña ni sesiones', async () => {
    const tx = {
      driver: { findFirst: jest.fn().mockResolvedValueOnce({ userId: 'u1' }).mockResolvedValueOnce({ id: 'd1', user: { name: 'Ana' } }) },
      user: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const transaction = jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn(tx)) as any);
    const response = await app.inject({ method: 'PATCH', url: '/wingslab/restaurant/drivers/d1', headers: { authorization: owner },
      payload: { name: ' Ana ', lastName: ' Pérez ', phone } });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.id).toBe('d1');
    expect(tx.driver.findFirst.mock.calls[0][0].where).toEqual({ id: 'd1', restaurantId: RESTAURANT_ID, user: { role: 'DRIVER' } });
    expect(tx.user.findFirst).toHaveBeenCalledWith({ where: { id: { not: 'u1' }, role: 'DRIVER', OR: [{ phone }, { phoneNormalized: phone }] }, select: { id: true } });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', role: 'DRIVER', driver: { id: 'd1', restaurantId: RESTAURANT_ID } },
      data: { name: 'Ana', lastName: 'Pérez', phone, phoneNormalized: phone },
    });
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable' });
  });

  it('valida edición, autorización y pertenencia', async () => {
    const tx = { driver: { findFirst: jest.fn().mockResolvedValue(null) } };
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn(tx)) as any);
    const send = (payload: object, authorization = owner) => app.inject({ method: 'PATCH', url: '/wingslab/restaurant/drivers/other', headers: { authorization }, payload });
    for (const payload of [{}, { phone: '5512345678 ' }, { name: ' ' }, { lastName: '' }, { status: 'ACTIVE' }, { password: 'secret' }]) {
      expect((await send(payload)).statusCode).toBe(400);
    }
    const customer = `Bearer ${app.jwt.sign({ sub: 'customer', role: 'CUSTOMER' })}`;
    expect((await send({ name: 'Ana' }, customer)).statusCode).toBe(403);
    expect((await send({ name: 'Ana' })).statusCode).toBe(404);
    expect(tx.driver.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'other', restaurantId: RESTAURANT_ID }) }));
    jest.mocked(prisma.restaurant.findFirst).mockResolvedValueOnce(null);
    expect((await send({ name: 'Ana' })).statusCode).toBe(403);
  });

  it('rechaza duplicados y conflictos de índice sin filtrar errores', async () => {
    const tx = {
      driver: { findFirst: jest.fn().mockResolvedValue({ userId: 'u1' }) },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'u2' }), updateMany: jest.fn() },
    };
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn(tx)) as any);
    const send = () => app.inject({ method: 'PATCH', url: '/wingslab/restaurant/drivers/d1', headers: { authorization: owner }, payload: { phone } });
    expect((await send()).statusCode).toBe(409);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    tx.user.findFirst.mockResolvedValue(null);
    tx.user.updateMany.mockRejectedValueOnce({ code: 'P2002' }).mockRejectedValueOnce(new Error('detalle sensible'));
    expect((await send()).statusCode).toBe(409);
    const failure = await send();
    expect(failure.statusCode).toBe(503);
    expect(failure.body).not.toContain('detalle sensible');
  });

  it('desactiva ambos estados y revoca renovaciones en una transacción', async () => {
    jest.spyOn(prisma.driver, 'findFirst').mockResolvedValue({ userId: 'user-d1' } as never);
    const tx = {
      driver: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn(tx)) as any);
    const response = await app.inject({ method: 'DELETE', url: '/wingslab/restaurant/drivers/d1', headers: { authorization: owner } });
    expect(response.statusCode).toBe(200);
    expect(tx.driver.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'd1', restaurantId: RESTAURANT_ID, userId: 'user-d1' },
      data: { status: 'INACTIVE', availability: 'OFFLINE' },
    }));
    expect(tx.user.updateMany).toHaveBeenCalledWith({ where: { id: 'user-d1', role: 'DRIVER' }, data: { status: 'INACTIVE' } });
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'user-d1', revokedAt: null } }));
    expect(tx.$executeRaw).toHaveBeenCalledTimes(4);
    const statements = tx.$executeRaw.mock.calls.map((call: unknown[]) => (call[0] as string[]).join(''));
    expect(statements.filter(sql => sql.includes('DELETE FROM "PushSubscription"'))).toHaveLength(1);
    expect(statements.filter(sql => sql.includes('DELETE FROM "FcmToken"'))).toHaveLength(1);
  });

  it('emite sesión limitada y comprueba estado en cada consulta', async () => {
    jest.spyOn(sessions, 'createDriverAccountSession').mockResolvedValue({
      id: '12345678-1234-1234-1234-123456789012', userId: 'driver-user',
      refreshToken: 'opaque', refreshExpiresAt: new Date(Date.now() + 10000),
    });
    jest.spyOn(sessions, 'validateDriverAccountSession').mockResolvedValue(true);
    const hash = await bcrypt.hash(plain, 4);
    jest.mocked(prisma.user.findMany).mockResolvedValue([{
      id: 'driver-user', phone: '5512345678', password: hash, status: 'ACTIVE',
      driver: { id: 'driver', status: 'ACTIVE', restaurantId: RESTAURANT_ID,
        restaurant: { status: 'ACTIVE', user: { status: 'ACTIVE', role: 'RESTAURANT' } } },
    }] as never);
    const login = await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload: { phone, password: plain } });
    expect(login.statusCode).toBe(200);
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { role: 'DRIVER', OR: [{ phoneNormalized: phone }, { phone }] }, take: 2,
    }));
    const token = login.json().data.token;
    expect((await app.inject({ method: 'GET', url: '/driver-panel/me', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(404);
    jest.spyOn(prisma.driver, 'findFirst').mockResolvedValue(null);
    const me = await app.inject({ method: 'GET', url: '/auth/wingslab-driver/me', headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(401);
  });

  it('exige exactamente diez dígitos y no acepta correo como acceso', async () => {
    for (const payload of [
      { email, password: plain }, { phone: '+525512345678', password: plain },
      { phone: '551234567', password: plain }, { phone: '5512345678 ', password: plain },
      { phone: 5512345678, password: plain },
    ]) {
      expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(400);
    }
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('rechaza teléfonos ambiguos entre registros antiguos y normalizados', async () => {
    const hash = await bcrypt.hash(plain, 4);
    jest.mocked(prisma.user.findMany).mockResolvedValue([{ id: 'a', password: hash }, { id: 'b', password: hash }] as never);
    const response = await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload: { phone, password: plain } });
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain('token');
  });

  it('rechaza credenciales inactivas y falla cerrado si Redis no está disponible', async () => {
    jest.mocked(prisma.user.findMany).mockResolvedValue([{ password: await bcrypt.hash(plain, 4), status: 'INACTIVE' }] as never);
    const payload = { phone, password: plain };
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(401);
    jest.mocked(redis.getRedis().eval).mockRejectedValue(new Error('offline') as never);
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(503);
  });

  it('limita los intentos por cuenta incluso desde loopback', async () => {
    jest.mocked(prisma.user.findMany).mockResolvedValue([{ password: await bcrypt.hash(plain, 4), status: 'INACTIVE' }] as never);
    const payload = { phone, password: plain };
    for (let i = 0; i < 10; i++) {
      expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(401);
    }
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(429);
  });

  it('no renueva la ventana al recibir intentos bloqueados', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.mocked(prisma.user.findMany).mockResolvedValue([{ password: await bcrypt.hash(plain, 4), status: 'INACTIVE' }] as never);
    const payload = { phone, password: plain };
    for (let i = 0; i < 10; i++) await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload });
    now += 899_000;
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(429);
    now += 1_001;
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload })).statusCode).toBe(401);
    expect(jest.mocked(redis.getRedis().eval).mock.calls[0][0]).toContain("n == 1 or redis.call('TTL', KEYS[1]) < 0");
  });

  it('detecta correo existente sin distinguir mayúsculas y conflictos de índice', async () => {
    const create = jest.spyOn(prisma.user, 'create').mockRejectedValue({ code: 'P2002' });
    const payload = { name: 'Repartidor', phone: '5512345678', email: ' Driver-Test@Example.com ', password: plain };
    jest.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'existing' } as never);
    const request = () => app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner }, payload });
    expect((await request()).statusCode).toBe(409);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { OR: [{ email: { equals: email, mode: 'insensitive' } }, { role: 'DRIVER', OR: [{ phone }, { phoneNormalized: phone }] }] }, select: { id: true } });
    expect(create).not.toHaveBeenCalled();
    expect((await request()).statusCode).toBe(409);
  });

  it('oculta detalles de fallos de almacenamiento al crear o iniciar sesión', async () => {
    const secret = 'error sensible password token';
    jest.mocked(prisma.user.findFirst).mockRejectedValue(new Error(secret));
    jest.mocked(prisma.user.findMany).mockRejectedValue(new Error(secret));
    const create = await app.inject({ method: 'POST', url: '/wingslab/restaurant/drivers', headers: { authorization: owner },
      payload: { name: 'Repartidor', phone: '5512345678', email, password: plain } });
    const login = await app.inject({ method: 'POST', url: '/auth/wingslab-driver/login', payload: { phone, password: plain } });
    expect(create.statusCode).toBe(503);
    expect(login.statusCode).toBe(503);
    expect(create.body + login.body).not.toContain(secret);
  });
});
