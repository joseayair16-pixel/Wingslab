import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  actOnDriverDelivery, claimDriverDelivery, claimAvailableDriverDelivery, DriverDeliveryError, getDriverDelivery, getDriverDeliveryHistorySummary, listAvailableDriverDeliveries, listDriverDeliveries, listDriverDeliveryHistory,
} from './driver-delivery-account';

jest.mock('@sadel/shared', () => ({
  getWingslabApiUrl: () => 'https://api.example.test/api',
  hasRecentUserActivity: () => false,
}));

const session = { token: 'session-test', expiresAt: Date.now() + 3_600_000 };
const qr = 'q'.repeat(43);
const base = 'https://api.example.test/api/wingslab/driver/delivery';
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

afterEach(() => { jest.restoreAllMocks(); });

describe('cliente aislado de reparto por cuenta', () => {
  it.each([
    { action: 'start' as const },
    { action: 'arrive' as const },
    { action: 'location' as const, coords: [19, -99] as [number, number] },
    { action: 'deliver' as const, pin: '1234' },
  ])('no reintenta $action si un backend incompatible exige claimVersion', async command => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ success: false, error: { code: 'CLAIM_VERSION_REQUIRED' } }), { status: 400 },
    ));
    await expect(actOnDriverDelivery(session, 'order', command)).rejects.toMatchObject({ kind: 'http', status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).not.toHaveProperty('claimVersion');
  });
  it('valida el resumen completo del periodo sin inventar cifras', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok({ period: 'week', count: 3, start: '2026-12-07T06:00:00Z', end: '2026-12-14T06:00:00Z', extra: 'privado' }))
      .mockResolvedValueOnce(ok({ period: 'week', count: -1, start: '2026-12-07T06:00:00Z', end: '2026-12-14T06:00:00Z' }));
    expect(await getDriverDeliveryHistorySummary(session, 'week')).toEqual({ period: 'week', count: 3, start: '2026-12-07T06:00:00Z', end: '2026-12-14T06:00:00Z' });
    expect(fetchMock.mock.calls[0][0]).toBe(`${base}/history/summary?period=week`);
    await expect(getDriverDeliveryHistorySummary(session, 'week')).rejects.toMatchObject({ kind: 'invalid-response' });
  });
  it('consulta historial paginado con Bearer y descarta datos adicionales', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(ok({
      items: [{ orderId: 'a', orderReference: null, dailyCounter: null, confirmedAt: '2026-01-02T12:00:00Z', customer: 'privado' }],
      nextCursor: 'a+/=',
    }));
    expect(await listDriverDeliveryHistory(session, 'a+/=')).toEqual({
      items: [{ orderId: 'a', orderReference: null, dailyCounter: null, confirmedAt: '2026-01-02T12:00:00Z' }], nextCursor: 'a+/=',
    });
    expect(fetchMock).toHaveBeenCalledWith(`${base}/history?limit=20&cursor=a%2B%2F%3D`, expect.objectContaining({
      method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { Authorization: 'Bearer session-test' },
    }));
  });

  it('rechaza historial mal formado y conserva errores de autorización', async () => {
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok({ items: [{ orderId: 'a', orderReference: '42', dailyCounter: null, confirmedAt: 'inválida' }], nextCursor: null }))
      .mockResolvedValueOnce(ok({ items: [], nextCursor: '' }))
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(listDriverDeliveryHistory(session)).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(listDriverDeliveryHistory(session)).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(listDriverDeliveryHistory(session)).rejects.toMatchObject({ kind: 'unauthorized' });
    await expect(listDriverDeliveryHistory(session)).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(listDriverDeliveryHistory(session, '')).rejects.toMatchObject({ kind: 'invalid-input' });
  });
  it('no borra ni reintenta una acción cuando otra pestaña renovó durante un 401', async () => {
    const current = { token: 'old', expiresAt: Date.now() + 3600000, refreshToken: 'A'.repeat(43),
      refreshExpiresAt: Date.now() + 3600000, sessionKey: 'family' };
    let value = JSON.stringify(current);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: () => value, setItem: (_key: string, next: string) => { value = next; }, removeItem: () => { value = ''; },
    } });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      value = JSON.stringify({ ...current, token: 'new' });
      return new Response('', { status: 401 });
    });
    try {
      await expect(actOnDriverDelivery(current, 'o', { action: 'start' })).rejects.toMatchObject({ kind: 'network' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(JSON.parse(value).token).toBe('new');
      expect(JSON.parse(value).refreshToken).toBe(current.refreshToken);
    } finally { Reflect.deleteProperty(globalThis, 'localStorage'); }
  });
  it('conserva nombre y pago sin exponer datos adicionales y reclama por ID', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'a/b', orderReference: '42', status: 'PREPARING', customerName: 'Jose Lopez', paymentMethod: 'CREDIT_CARD', paymentStatus: 'COMPLETED', customer: { phone: 'privado' } }]))
      .mockResolvedValueOnce(ok({ orderId: 'a/b' }));
    expect(await listAvailableDriverDeliveries(session)).toEqual([{ id: 'a/b', orderReference: '42', status: 'PREPARING', dailyCounter: null, neighborhood: null, city: null, restaurantLatitude: null, restaurantLongitude: null, createdAt: null, cashToCollect: null, customerName: 'Jose Lopez', preparationDeadlineAt: null, deliveryDistanceKm: null, paymentMethod: 'CREDIT_CARD', paymentStatus: 'COMPLETED' }]);
    await claimAvailableDriverDelivery(session, 'a/b');
    expect(fetchMock.mock.calls[0][0]).toBe(`${base}/available`);
    expect(fetchMock).toHaveBeenLastCalledWith(`${base}/orders/a%2Fb/claim`, expect.objectContaining({
      method: 'POST', body: '{}', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: 'Bearer session-test', 'Content-Type': 'application/json' },
    }));
  });

  it('rechaza estados, IDs y confirmaciones inválidos y conserva conflictos', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'a', orderReference: '42', status: 'IN_TRANSIT' }]))
      .mockResolvedValueOnce(ok([{ id: 'a', orderReference: '42', status: 'READY' }, { id: 'a', orderReference: '42', status: 'READY' }]))
      .mockResolvedValueOnce(ok({ orderId: 'otro' }))
      .mockResolvedValueOnce(new Response('', { status: 409 }));
    await expect(listAvailableDriverDeliveries(session)).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(listAvailableDriverDeliveries(session)).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(claimAvailableDriverDelivery(session, '..')).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(claimAvailableDriverDelivery(session, 'a')).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(claimAvailableDriverDelivery(session, 'a')).rejects.toMatchObject({ kind: 'conflict' });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
  it('reclama mediante Bearer y cuerpo JSON sin guardar ni devolver el QR', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(ok({ orderId: 'order-test' }));
    const setItem = jest.fn();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem } });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { setItem } });
    try {
      const result = await claimDriverDelivery(session, qr);
      expect(result).toBe('order-test');
      expect(fetchMock).toHaveBeenCalledWith(`${base}/claim`, expect.objectContaining({
        method: 'POST', body: JSON.stringify({ token: qr }), cache: 'no-store',
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { Authorization: 'Bearer session-test', 'Content-Type': 'application/json' },
      }));
      expect(fetchMock.mock.calls[0][0]).not.toContain(qr);
      expect(result).not.toContain(qr);
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
      Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });

  it('lista IDs sin fecha y consulta el detalle por ID codificado', async () => {
    const detail = {
      id: 'order/test', orderReference: 'REF', dailyCounter: null, status: 'READY',
      driverArrivedAtCustomer: null, totalAmount: 100, deliveryFee: 10, paymentMethod: 'CASH',
      paymentStatus: 'PENDING', deliveryAddress: null, notes: null, items: [],
      restaurant: { name: 'Restaurante ficticio', phone: null, address: null, latitude: null, longitude: null },
      customer: { name: 'Cliente ficticio', lastName: null, phone: null },
    };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([{ id: detail.id }])).mockResolvedValueOnce(ok(detail));
    expect(await listDriverDeliveries(session)).toEqual([detail.id]);
    expect(await getDriverDelivery(session, detail.id)).toEqual(detail);
    expect(fetchMock.mock.calls[0][0]).toBe(`${base}/orders`);
    expect(fetchMock.mock.calls[1][0]).toBe(`${base}/orders/order%2Ftest`);
  });

  it('envía las cuatro acciones y sus cuerpos reales', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    await actOnDriverDelivery(session, 'o', { action: 'start' });
    await actOnDriverDelivery(session, 'o', { action: 'arrive' });
    await actOnDriverDelivery(session, 'o', { action: 'location', coords: [19, -99] });
    await actOnDriverDelivery(session, 'o', { action: 'deliver', pin: '1234' });
    await actOnDriverDelivery(session, 'o', { action: 'deliver', cashReceived: true });
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
      [`${base}/orders/o/start`, '{}'], [`${base}/orders/o/arrive`, '{}'],
      [`${base}/orders/o/location`, '{"coords":[19,-99]}'],
      [`${base}/orders/o/deliver`, '{"pin":"1234"}'],
      [`${base}/orders/o/deliver`, '{"cashReceived":true}'],
    ]);
  });

  it('distingue 401, 409, API bloqueada y fallo de red sin fingir éxito', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new Error('network secret'));
    for (const [kind, status] of [['unauthorized', 401], ['conflict', 409], ['unavailable', 404], ['unavailable', 503], ['network', null]] as const) {
      await expect(listDriverDeliveries(session)).rejects.toMatchObject({ kind, status });
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('rechaza sesión expirada, QR inválido, respuesta inválida y datos incompletos', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([{ id: '' }]))
      .mockResolvedValueOnce(ok({ id: 'wrong', status: 'READY', paymentStatus: 'PENDING' }))
      .mockResolvedValueOnce(new Response('not json', { status: 200 }));
    await expect(listDriverDeliveries({ ...session, expiresAt: 1 })).rejects.toMatchObject({ kind: 'unauthorized' });
    await expect(claimDriverDelivery(session, 'bad')).rejects.toMatchObject({ kind: 'invalid-input' });
    await expect(listDriverDeliveries(session)).rejects.toBeInstanceOf(DriverDeliveryError);
    await expect(actOnDriverDelivery(session, 'o', { action: 'start' })).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(listDriverDeliveries(session)).rejects.toMatchObject({ kind: 'invalid-response' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
