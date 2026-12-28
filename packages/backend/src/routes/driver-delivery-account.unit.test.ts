import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { driverDeliveryApiEnabled, registerDriverDeliveryAccountRoutes } from './driver-delivery-account.routes';
import { prisma } from '../config/database';
import { claimQrDelivery } from '../services/qr-delivery-claim.service';
import { claimedOwnDeliveryActionById, readClaimedOwnDeliveryById } from '../services/own-delivery.service';
import { emitNotification } from '../services/socket.service';
import { sendPushNotification } from '../services/notification.service';
import { assignOwnDelivery, listRestaurantDeliveryAssignments, reassignOwnDelivery } from '../services/delivery-assignment.service';
import { validateDriverAccountSession } from '../services/driver-account-session.service';

jest.mock('../services/account-session.service', () => ({
  ...jest.requireActual('../services/account-session.service'),
  // Estas suites prueban reglas de negocio; la verificación de sesión HTTP
  // tiene su propia suite en middleware/account-session-auth.unit.test.ts.
  verifyAccountSession: async () => true,
}));

jest.mock('../config/database', () => ({ prisma: { $queryRaw: jest.fn(), $transaction: jest.fn(), user: { findUnique: jest.fn() } } }));
jest.mock('../services/qr-delivery-claim.service', () => ({ claimQrDelivery: jest.fn() }));
jest.mock('../services/own-delivery.service', () => ({ claimedOwnDeliveryActionById: jest.fn(), readClaimedOwnDeliveryById: jest.fn() }));
jest.mock('../services/socket.service', () => ({ emitNotification: jest.fn() }));
jest.mock('../services/notification.service', () => ({ sendPushNotification: jest.fn() }));
jest.mock('../services/delivery-assignment.service', () => ({ assignOwnDelivery: jest.fn(), listRestaurantDeliveryAssignments: jest.fn(), reassignOwnDelivery: jest.fn() }));
jest.mock('./driver-delivery-account.interlock', () => ({ accountDeliverySecurityInterlockSatisfied: () => true }));
jest.mock('../services/driver-account-session.service', () => ({ validateDriverAccountSession: jest.fn() }));

const flags = {
  WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1',
  WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1',
  WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1',
};
const base = '/wingslab/driver/delivery';
const token = 'a'.repeat(43);
const claimVersion = '00000000-0000-4000-8000-000000000001';
const order = { id: 'order', status: 'IN_TRANSIT', paymentStatus: 'PENDING',
  claimVersion,
  deliveryPin: 'secret1', handoverPin: 'secret2', pickupPin: 'secret3',
  customer: { user: { id: 'customer', name: 'Test', phone: '123' } },
  restaurant: { userId: 'restaurant', name: 'Test' }, items: [] };

describe('API de reparto por cuenta', () => {
  const previous = { ...process.env };
  let app: ReturnType<typeof Fastify>;
  let auth: string;
  async function start() {
    app = Fastify();
    await app.register(jwt, { secret: 'test-secret-not-used-outside-test' });
    await registerDriverDeliveryAccountRoutes(app);
    auth = `Bearer ${app.jwt.sign({ sub: 'verified-subject', role: 'DRIVER', scope: 'wingslab-driver-account' })}`;
  }
  beforeEach(() => {
    Object.assign(process.env, flags);
    jest.resetAllMocks();
    jest.mocked(validateDriverAccountSession).mockResolvedValue(true);
    jest.mocked(prisma.$queryRaw).mockResolvedValue([{ ok: true }] as never);
  });
  test('una sesión revocada no accede a reparto', async () => {
    await start();
    jest.mocked(validateDriverAccountSession).mockResolvedValue(false);
    expect((await app.inject({ url: `${base}/orders`, headers: { authorization: auth } })).statusCode).toBe(401);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  test('el interlock real sigue cerrado incluso con los flags activos', () => {
    const actual = jest.requireActual<typeof import('./driver-delivery-account.interlock')>('./driver-delivery-account.interlock');
    expect(actual.accountDeliverySecurityInterlockSatisfied()).toBe(false);
  });
  test('disponibles devuelve proyección mínima y claim usa el sujeto autenticado', async () => {
    await start();
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never)
      .mockResolvedValueOnce([{ id: 'order', orderReference: 'W1', dailyCounter: 1, status: 'PREPARING', customerName: 'Jose Lopez', paymentMethod: 'CREDIT_CARD', paymentStatus: 'COMPLETED' }] as never);
    const list = await app.inject({ method: 'GET', url: `${base}/available`, headers: { authorization: auth } });
    expect(list.json()).toEqual({ success: true, data: [{ id: 'order', orderReference: 'W1', dailyCounter: 1, status: 'PREPARING', customerName: 'Jose Lopez', paymentMethod: 'CREDIT_CARD', paymentStatus: 'COMPLETED' }] });
    const sql = (jest.mocked(prisma.$queryRaw).mock.calls[1][0] as unknown as TemplateStringsArray).join('?');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).not.toMatch(/phone|"street"|"number"|"reference"/i);
    expect(sql).toContain('a."neighborhood"');
    expect(sql).toContain('a."city"');
    expect(sql).toContain('cu."lastName"');
    expect(sql).toContain('o."paymentMethod"');
    expect(sql).toContain(`o."paymentStatus" = 'PENDING'`);
    expect(sql).not.toMatch(/\bLIMIT\b/i);
    expect(sql).toContain('ORDER BY o."createdAt" ASC, o."id" ASC');
    jest.mocked(assignOwnDelivery).mockResolvedValue({ orderId: 'order' });
    const claim = await app.inject({ method: 'POST', url: `${base}/orders/order/claim`, headers: { authorization: auth }, payload: {} });
    expect(claim.json()).toEqual({ success: true, data: { orderId: 'order' } });
    expect(assignOwnDelivery).toHaveBeenCalledWith(prisma, 'order', { kind: 'driver', subject: 'verified-subject' });
    const invalid = await app.inject({ method: 'POST', url: `${base}/orders/order/claim`, headers: { authorization: auth }, payload: { driverId: 'other' } });
    expect(invalid.statusCode).toBe(400);
  });
  test('disponibles no trunca más de cien pedidos', async () => {
    await start();
    const orders = Array.from({ length: 125 }, (_, i) => ({
      id: `order-${i}`, orderReference: `W${i}`, dailyCounter: i, status: 'READY',
    }));
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce(orders as never);
    const response = await app.inject({ method: 'GET', url: `${base}/available`, headers: { authorization: auth } });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual(orders);
  });
  test('asignación exige sesión de restaurante y valida el cuerpo', async () => {
    await start();
    jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    const url = '/wingslab/restaurant/delivery/orders/order/assign';
    const owner = `Bearer ${app.jwt.sign({ sub: 'assignment-test-owner', role: 'RESTAURANT' })}`;
    expect((await app.inject({ method: 'POST', url, headers: { authorization: auth }, payload: { driverId: 'driver' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, headers: { authorization: owner }, payload: { driverId: 'driver', extra: 1 } })).statusCode).toBe(400);
    jest.mocked(assignOwnDelivery).mockResolvedValue({ orderId: 'order' });
    const response = await app.inject({ method: 'POST', url, headers: { authorization: owner }, payload: { driverId: 'driver' } });
    expect(response.json()).toEqual({ success: true, data: { orderId: 'order' } });
    expect(assignOwnDelivery).toHaveBeenCalledWith(prisma, 'order', { kind: 'restaurant', subject: 'assignment-test-owner', driverId: 'driver' });
  });
  test('avisa al repartidor tras asignación sin exponer datos y tolera fallo push', async () => {
    await start();
    jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    const owner = `Bearer ${app.jwt.sign({ sub: 'assignment-test-owner', role: 'RESTAURANT' })}`;
    jest.mocked(assignOwnDelivery).mockResolvedValueOnce({ orderId: 'order', notificationUserId: 'driver-user' })
      .mockResolvedValueOnce({ orderId: 'order' });
    jest.mocked(sendPushNotification).mockRejectedValueOnce(new Error('offline'));
    const request = { method: 'POST' as const, url: '/wingslab/restaurant/delivery/orders/order/assign', headers: { authorization: owner }, payload: { driverId: 'driver' } };
    const response = await app.inject(request);
    expect(response.json()).toEqual({ success: true, data: { orderId: 'order' } });
    expect(sendPushNotification).toHaveBeenCalledWith('driver-user', expect.objectContaining({
      tag: 'delivery-assignment-order',
      requireInteraction: true,
      nativeRing: false,
      data: { orderId: 'order', event: 'delivery:assigned', url: '/reparto/' },
    }));
    await app.inject(request);
    expect(sendPushNotification).toHaveBeenCalledTimes(1);
  });
  test('lista de asignaciones exige restaurante y readiness', async () => {
    await start();
    jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
    const url = '/wingslab/restaurant/delivery/assignments';
    const owner = `Bearer ${app.jwt.sign({ sub: 'assignment-list-owner', role: 'RESTAURANT' })}`;
    expect((await app.inject({ method: 'GET', url, headers: { authorization: auth } })).statusCode).toBe(401);
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never);
    expect((await app.inject({ method: 'GET', url, headers: { authorization: owner } })).statusCode).toBe(503);
    expect(listRestaurantDeliveryAssignments).not.toHaveBeenCalled();
    jest.mocked(listRestaurantDeliveryAssignments).mockResolvedValue([{ orderId: 'order', driverId: 'driver', driverName: 'Test', status: 'PREPARING' }]);
    const response = await app.inject({ method: 'GET', url, headers: { authorization: owner } });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ success: true, data: [{ orderId: 'order', driverId: 'driver', driverName: 'Test', status: 'PREPARING' }] });
    expect(listRestaurantDeliveryAssignments).toHaveBeenCalledWith(prisma, 'assignment-list-owner');
  });
  test('reasignación requiere opt-in separado y migración adicional', async () => {
    const key = 'WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB';
    const old = process.env[key];
    const url = '/wingslab/restaurant/delivery/orders/order/reassign';
    const payload = { driverId: 'driver', expectedVersion: '00000000-0000-4000-8000-000000000001' };
    try {
      delete process.env[key];
      await start();
      expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(404);
      await app.close();
      process.env[key] = '1';
      await start();
      jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
      const owner = `Bearer ${app.jwt.sign({ sub: 'reassign-owner', role: 'RESTAURANT' })}`;
      jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([{ ok: false }] as never);
      const response = await app.inject({ method: 'POST', url, headers: { authorization: owner }, payload });
      expect(response.statusCode).toBe(503);
      expect(reassignOwnDelivery).not.toHaveBeenCalled();
      const calls = jest.mocked(prisma.$queryRaw).mock.calls;
      expect(calls[calls.length - 1][1]).toContain('20261208000000_qr_claim_reassignment');
    } finally {
      if (old === undefined) delete process.env[key]; else process.env[key] = old;
    }
  });
  test('reasignación exitosa avisa solo al nuevo repartidor', async () => {
    process.env.WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB = '1';
    try {
      await start();
      jest.mocked(prisma.user.findUnique).mockResolvedValue({ status: 'ACTIVE', role: 'RESTAURANT' } as never);
      const owner = `Bearer ${app.jwt.sign({ sub: 'reassign-owner', role: 'RESTAURANT' })}`;
      jest.mocked(reassignOwnDelivery).mockResolvedValue({ orderId: 'order', claimVersion, notificationUserId: 'new-user' });
      jest.mocked(sendPushNotification).mockResolvedValue({ success: true, totalSent: 1, totalAttempted: 1 });
      const response = await app.inject({ method: 'POST', url: '/wingslab/restaurant/delivery/orders/order/reassign',
        headers: { authorization: owner }, payload: { driverId: 'driver', expectedVersion: claimVersion } });
      expect(response.json()).toEqual({ success: true, data: { orderId: 'order', claimVersion } });
      expect(sendPushNotification).toHaveBeenCalledTimes(1);
      expect(sendPushNotification).toHaveBeenCalledWith('new-user', expect.objectContaining({
        tag: 'delivery-assignment-order',
        requireInteraction: true,
        nativeRing: false,
        data: { orderId: 'order', event: 'delivery:assigned', url: '/reparto/' },
      }));
    } finally {
      delete process.env.WINGSLAB_DRIVER_DELIVERY_REASSIGN_LAB;
    }
  });
  test('rechaza acciones fuera del contrato sin tocar la entrega', async () => {
    await start();
    for (const action of ['safe-place', 'no-show']) {
      const response = await app.inject({ method: 'POST', url: `${base}/orders/order/${action}`, headers: { authorization: auth } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_PARAMS');
    }
    expect(claimedOwnDeliveryActionById).not.toHaveBeenCalled();
    expect(emitNotification).not.toHaveBeenCalled();
    expect(sendPushNotification).not.toHaveBeenCalled();
  });
  afterEach(async () => {
    if (app) await app.close();
    for (const key of Object.keys(flags) as Array<keyof typeof flags>) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  });
  test('exige los tres flags y captura el estado al registrar', async () => {
    for (const key of Object.keys(flags) as Array<keyof typeof flags>) {
      expect(driverDeliveryApiEnabled({ ...flags, [key]: undefined })).toBe(false);
    }
    delete process.env.WINGSLAB_QR_CLAIM_BEARER_PROTECTION;
    await start();
    Object.assign(process.env, flags);
    for (const [method, url] of [['POST', `${base}/claim`], ['GET', `${base}/orders`],
      ['GET', `${base}/orders/order`], ['POST', `${base}/orders/order/start`],
      ['GET', '/wingslab/restaurant/delivery/assignments']] as const) {
      const response = await app.inject({ method, url, headers: { authorization: auth } });
      expect(response.statusCode).toBe(404);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
  test('verifica firma, rol, scope y migración antes de acceder', async () => {
    await start();
    for (const payload of [
      { sub: 'x', role: 'DRIVER' }, { sub: 'x', role: 'CUSTOMER', scope: 'wingslab-driver-account' },
      { sub: '', role: 'DRIVER', scope: 'wingslab-driver-account' },
    ]) {
      const response = await app.inject({ method: 'GET', url: `${base}/orders`, headers: { authorization: `Bearer ${app.jwt.sign(payload)}` } });
      expect(response.statusCode).toBe(401);
    }
    expect((await app.inject({ method: 'GET', url: `${base}/orders`, headers: { authorization: 'Bearer invalid' } })).statusCode).toBe(401);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: false }] as never);
    expect((await app.inject({ method: 'GET', url: `${base}/orders`, headers: { authorization: auth } })).statusCode).toBe(503);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
  test('readiness exige todas las migraciones requeridas completadas y no revertidas en una consulta', async () => {
    await start();
    jest.mocked(claimQrDelivery).mockResolvedValue({ orderId: 'order', driverId: 'private', claimedAt: new Date() });
    const response = await app.inject({ method: 'POST', url: `${base}/claim`, headers: { authorization: auth }, payload: { token } });
    expect(response.statusCode).toBe(200);
    const [template, required] = jest.mocked(prisma.$queryRaw).mock.calls[0] as unknown as [TemplateStringsArray, string[]];
    const sql = template.join('?');
    expect(required).toEqual([
      '20261202000000_qr_delivery_claim',
      '20261205000000_delivery_confirmation_audit',
      '20261207000000_qr_claim_version',
    ]);
    expect(sql).toContain('unnest(?::text[])');
    expect(sql).toContain('"finished_at" IS NOT NULL');
    expect(sql).toContain('"rolled_back_at" IS NULL');
  });
  test.each([
    ['claim o audit ausente, incompleta o revertida', [{ ok: false }]],
    ['sin resultado', []],
    ['resultado nulo', [{ ok: null }]],
    ['resultado inesperado', [{ ok: 'true' }]],
    ['filas adicionales', [{ ok: true }, { ok: true }]],
    ['error de consulta', new Error('database unavailable')],
  ])('readiness falla cerrado en todas las rutas: %s', async (_reason, result) => {
    await start();
    if (result instanceof Error) jest.mocked(prisma.$queryRaw).mockRejectedValue(result);
    else jest.mocked(prisma.$queryRaw).mockResolvedValue(result as never);
    for (const [method, url] of [['POST', `${base}/claim`], ['GET', `${base}/orders`],
      ['GET', `${base}/orders/order`], ['POST', `${base}/orders/order/deliver`]] as const) {
      const response = await app.inject({ method, url, headers: { authorization: auth }, payload: method === 'POST' ? { token } : undefined });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('DELIVERY_UNAVAILABLE');
    }
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
    expect(claimQrDelivery).not.toHaveBeenCalled();
    expect(readClaimedOwnDeliveryById).not.toHaveBeenCalled();
    expect(claimedOwnDeliveryActionById).not.toHaveBeenCalled();
    expect(emitNotification).not.toHaveBeenCalled();
    expect(sendPushNotification).not.toHaveBeenCalled();
  });
  test('claim usa solo subject firmado y no devuelve token o identidad interna', async () => {
    await start();
    jest.mocked(claimQrDelivery).mockResolvedValue({ orderId: 'order', driverId: 'private', claimedAt: new Date() });
    const response = await app.inject({ method: 'POST', url: `${base}/claim`, headers: { authorization: auth }, payload: { token } });
    expect(response.json()).toEqual({ success: true, data: { orderId: 'order' } });
    expect(claimQrDelivery).toHaveBeenCalledWith(prisma, 'verified-subject', token);
    expect((await app.inject({ method: 'POST', url: `${base}/claim`, headers: { authorization: auth }, payload: { token, subject: 'other' } })).statusCode).toBe(400);
  });
  test('lista y detalle usan identidad autenticada; detalle no expone PIN', async () => {
    await start();
    jest.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ok: true }] as never).mockResolvedValueOnce([{ id: 'order', claimVersion }] as never);
    expect((await app.inject({ method: 'GET', url: `${base}/orders`, headers: { authorization: auth } })).json().data).toEqual([{ id: 'order', claimVersion }]);
    expect(jest.mocked(prisma.$queryRaw).mock.calls[1]).toContain('verified-subject');
    jest.mocked(readClaimedOwnDeliveryById).mockResolvedValue(order);
    const response = await app.inject({ method: 'GET', url: `${base}/orders/order`, headers: { authorization: auth } });
    expect(readClaimedOwnDeliveryById).toHaveBeenCalledWith(prisma, 'verified-subject', 'order');
    expect(response.body).not.toMatch(/secret[123]|deliveryPin|handoverPin|pickupPin/);
    expect(response.json().data.claimVersion).toBe(claimVersion);
  });
  test('acciones emiten efectos solo cuando cambian; entrega envía push', async () => {
    await start();
    jest.mocked(sendPushNotification).mockResolvedValue({} as never);
    jest.mocked(claimedOwnDeliveryActionById).mockResolvedValueOnce({ order, changed: false }).mockResolvedValueOnce({ order, changed: true });
    const send = () => app.inject({ method: 'POST', url: `${base}/orders/order/deliver`, headers: { authorization: auth }, payload: { pin: '1234', claimVersion } });
    expect((await send()).statusCode).toBe(200);
    expect(emitNotification).not.toHaveBeenCalled();
    const result = await send();
    expect(result.statusCode).toBe(200);
    expect(result.body).not.toMatch(/secret[123]|deliveryPin|handoverPin|pickupPin/);
    expect(claimedOwnDeliveryActionById).toHaveBeenCalledWith(prisma, 'verified-subject', 'order', 'deliver', { pin: '1234', claimVersion });
    expect(emitNotification).toHaveBeenCalledTimes(2);
    expect(sendPushNotification).toHaveBeenCalledTimes(1);
  });
  test.each(['start', 'arrive', 'location', 'deliver'])('acción %s rechaza clientes sin versión', async action => {
    await start();
    for (const payload of [{}, { claimVersion: 'invalid' }, { claimVersion: null }]) {
      const response = await app.inject({ method: 'POST', url: `${base}/orders/order/${action}`, headers: { authorization: auth }, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('CLAIM_VERSION_REQUIRED');
    }
    expect(claimedOwnDeliveryActionById).not.toHaveBeenCalled();
    expect(emitNotification).not.toHaveBeenCalled();
  });
});
