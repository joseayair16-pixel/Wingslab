import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { DriverAccountDashboard, type AccountDashboardState } from './driver-account-dashboard';

jest.mock('@sadel/shared', () => ({ getWingslabApiUrl: () => 'https://api.example.test/api' }));

const base = 'https://api.example.test/api/wingslab/driver/delivery';
const qr = 'Q'.repeat(43);
const session = { token: 'account-test', expiresAt: Date.now() + 3600000 };
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
const detail = (id: string) => ({
  id, orderReference: `REF-${id}`, dailyCounter: null, status: 'READY', driverArrivedAtCustomer: null,
  totalAmount: 120, deliveryFee: 10, paymentMethod: 'CASH', paymentStatus: 'PENDING',
  deliveryAddress: { street: 'Calle ficticia' }, notes: null, items: [],
  restaurant: { name: 'Restaurante ficticio', phone: null, address: null, latitude: null, longitude: null },
  customer: { name: 'Cliente ficticio', lastName: null, phone: null },
});

function setup() {
  const values = new Map([['wingslab_driver_account_session', JSON.stringify(session)]]);
  const setItem = jest.fn((key: string, value: string) => { values.set(key, value); });
  const storage: Storage = {
    get length() { return values.size; }, clear: () => values.clear(),
    getItem: key => values.get(key) ?? null, setItem,
    removeItem: key => { values.delete(key); }, key: index => [...values.keys()][index] ?? null,
  };
  const updates: AccountDashboardState[] = [];
  const unauthorized = jest.fn();
  const dashboard = new DriverAccountDashboard(storage, state => updates.push(state), unauthorized);
  return { dashboard, updates, storage, setItem, unauthorized };
}

afterEach(() => { jest.restoreAllMocks(); });

describe('comportamiento del panel de cuenta', () => {
  it('avisa solo de asignaciones nuevas detectadas en segundo plano', async () => {
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')));
    const { dashboard } = setup();
    const notify = jest.fn();
    await dashboard.refresh();
    await dashboard.refresh({ background: true, onNewAssignments: notify });
    await dashboard.refresh({ background: true, onNewAssignments: notify });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(1);
  });
  it('actualiza en segundo plano y retira una asignación liberada por el restaurante', async () => {
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(ok([]));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    const count = updates.length;
    await dashboard.refresh({ background: true });
    expect(updates.slice(count)).toEqual([expect.objectContaining({ status: 'ready', deliveries: [] })]);
  });

  it('no consulta en segundo plano cuando hay una acción de resultado incierto', async () => {
    const version = '00000000-0000-4000-8000-000000000001';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), claimVersion: version }))
      .mockResolvedValueOnce(ok({ enabled: true })).mockResolvedValueOnce(new Response('', { status: 409 }));
    const { dashboard } = setup();
    await dashboard.refresh();
    await dashboard.release('o');
    await dashboard.refresh({ background: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('envía la versión observada en acciones y GPS sin persistirla', async () => {
    const version = '00000000-0000-4000-8000-000000000001';
    const ready = { ...detail('o'), claimVersion: version };
    const transit = { ...ready, status: 'IN_TRANSIT' };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(ready))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    const { dashboard, setItem } = setup();
    await dashboard.refresh();
    expect(await dashboard.act('o', { action: 'start' })).toBe(true);
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({ claimVersion: version });
    expect(JSON.parse(fetchMock.mock.calls[5][1]?.body as string)).toEqual({ coords: [19, -99], claimVersion: version });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('libera solo con capability y versión; ante conflicto exige actualizar', async () => {
    const version = '00000000-0000-4000-8000-000000000001';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), claimVersion: version }))
      .mockResolvedValueOnce(ok({ enabled: true })).mockResolvedValueOnce(new Response('', { status: 409 }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(await dashboard.release('o')).toBe(false);
    expect(fetchMock.mock.calls[3][0]).toBe(`${base}/orders/o/release`);
    expect(JSON.parse(fetchMock.mock.calls[3][1]?.body as string)).toEqual({ expectedVersion: version });
    expect(await dashboard.release('o')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(updates.at(-1)?.message).toContain('Actualiza');
  });

  it('no libera con capability deshabilitada ni con backend sin versión', async () => {
    const version = '00000000-0000-4000-8000-000000000001';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), claimVersion: version }))
      .mockResolvedValueOnce(ok({ enabled: false }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')));
    const { dashboard } = setup();
    await dashboard.refresh();
    expect(await dashboard.release('o')).toBe(false);
    await dashboard.refresh();
    expect(await dashboard.release('o')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
  it('no libera una asignación distinta a la mostrada al abrir la confirmación', async () => {
    const version = '00000000-0000-4000-8000-000000000002';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), claimVersion: version }));
    const { dashboard } = setup();
    await dashboard.refresh();
    expect(await dashboard.release('o', '00000000-0000-4000-8000-000000000001')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('tras liberar correctamente recarga la lista sin cambios optimistas', async () => {
    const version = '00000000-0000-4000-8000-000000000001';
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), claimVersion: version }))
      .mockResolvedValueOnce(ok({ enabled: true })).mockResolvedValueOnce(ok({ orderId: 'o' }))
      .mockResolvedValueOnce(ok([]));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(await dashboard.release('o')).toBe(true);
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [] });
  });
  it('mantiene PREPARING asignado, bloquea acciones y GPS, y al refrescar habilita READY y después IN_TRANSIT', async () => {
    const preparing = { ...detail('o'), status: 'PREPARING' };
    const ready = detail('o');
    const transit = { ...ready, status: 'IN_TRANSIT' };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(preparing))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(ready))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [preparing] });
    expect(await dashboard.act('o', { action: 'start' })).toBe(false);
    expect(await dashboard.act('o', { action: 'arrive' })).toBe(false);
    expect(await dashboard.act('o', { action: 'deliver', cashReceived: true })).toBe(false);
    expect(await dashboard.act('o', { action: 'location', coords: [19, -99] })).toBe(false);
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ deliveries: [ready] });
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(false);
    expect(await dashboard.act('o', { action: 'start' })).toBe(true);
    expect(updates.at(-1)).toMatchObject({ deliveries: [transit] });
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(true);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${base}/orders/o/location`);
  });

  it('carga todos los IDs activos y sus detalles con Bearer sin ruta legacy ni filtro de fecha', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'old' }, { id: 'new' }]))
      .mockResolvedValueOnce(ok(detail('old'))).mockResolvedValueOnce(ok(detail('new')));
    const { dashboard, updates, setItem } = setup();
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [detail('old'), detail('new')] });
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([`${base}/orders`, `${base}/orders/old`, `${base}/orders/new`]);
    for (const [, init] of fetchMock.mock.calls) expect(init?.headers).toMatchObject({ Authorization: 'Bearer account-test' });
    expect(setItem).not.toHaveBeenCalled();
  });

  it('un 404 bloqueado o fallo de red no muestra lista vacía como éxito', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockRejectedValueOnce(new Error('offline'));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], message: expect.stringContaining('no está disponible') });
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], message: expect.stringContaining('conexión') });
  });

  it('un fallo de detalle no presenta el listado parcial como completo', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([{ id: 'old' }, { id: 'new' }]))
      .mockResolvedValueOnce(ok(detail('old'))).mockResolvedValueOnce(new Response('', { status: 503 }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [] });
  });

  it('reclama QR en cuerpo y refresca solo con IDs; no persiste ni consulta URLs legacy', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok({ orderId: 'claimed' }))
      .mockResolvedValueOnce(ok([{ id: 'claimed' }])).mockResolvedValueOnce(ok(detail('claimed')));
    const { dashboard, updates, setItem } = setup();
    expect(await dashboard.claim(`https://example.test/reparto/ver/${qr}`)).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`${base}/claim`, `${base}/orders`, `${base}/orders/claimed`]);
    expect(fetchMock.mock.calls[0][1]?.body).toBe(JSON.stringify({ token: qr }));
    expect(JSON.stringify(updates)).not.toContain(qr);
    expect(setItem).not.toHaveBeenCalled();
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [detail('claimed')] });
  });

  it('no interpreta conflicto o pérdida de respuesta del reclamo como éxito', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockRejectedValueOnce(new Error('offline'));
    const { dashboard, updates } = setup();
    expect(await dashboard.claim(qr)).toBe(false);
    expect(updates.at(-1)).toMatchObject({ claiming: false, message: expect.stringContaining('cambió') });
    expect(await dashboard.claim(qr)).toBe(false);
    expect(updates.at(-1)).toMatchObject({ claiming: false, message: expect.stringContaining('Consulta la lista') });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('en 401 borra la sesión anterior y solicita acceso, sin borrar una sesión reemplazada', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 401 }));
    const { dashboard, storage, unauthorized, updates } = setup();
    await dashboard.refresh();
    expect(storage.getItem('wingslab_driver_account_session')).toBeNull();
    expect(unauthorized).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toMatchObject({ status: 'unauthorized', deliveries: [] });
    const next = setup();
    next.storage.setItem('wingslab_driver_account_session', JSON.stringify({ ...session, token: 'new-session' }));
    await next.dashboard.refresh();
    expect(next.storage.getItem('wingslab_driver_account_session')).toContain('new-session');
    expect(next.unauthorized).not.toHaveBeenCalled();
    expect(next.updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], message: expect.stringContaining('sesión cambió') });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no publica respuestas tardías tras desmontar', async () => {
    let resolve!: (response: Response) => void;
    jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(done => { resolve = done; }));
    const { dashboard, updates } = setup();
    const pending = dashboard.refresh();
    dashboard.dispose();
    resolve(ok([]));
    await pending;
    expect(updates).toHaveLength(1);
    expect(updates[0].status).toBe('loading');
  });

  it('descarta una lista pendiente si otro pedido recibe 401', async () => {
    let resolve!: (response: Response) => void;
    jest.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(new Response('', { status: 401 }));
    const { dashboard, updates, unauthorized } = setup();
    const pending = dashboard.refresh();
    await dashboard.claim(qr);
    resolve(ok([]));
    await pending;
    expect(updates.at(-1)).toMatchObject({ status: 'unauthorized', deliveries: [] });
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('inicia, registra llegada y envía ubicación por ID con estado confirmado por servidor', async () => {
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    const arrived = { ...transit, driverArrivedAtCustomer: '2026-01-01T00:00:00.000Z' };
    const result = { id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(ok(result)).mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockResolvedValueOnce(ok(result)).mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(arrived))
      .mockResolvedValueOnce(ok(result)).mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(arrived));
    const { dashboard, updates, setItem } = setup();
    await dashboard.refresh();
    await dashboard.act('o', { action: 'start' });
    await dashboard.act('o', { action: 'arrive' });
    await dashboard.act('o', { action: 'location', coords: [19, -99] });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, init?.body, init?.headers])).toEqual([
      [`${base}/orders/o/start`, '{}', expect.objectContaining({ Authorization: 'Bearer account-test' })],
      [`${base}/orders/o/arrive`, '{}', expect.objectContaining({ Authorization: 'Bearer account-test' })],
      [`${base}/orders/o/location`, '{"coords":[19,-99]}', expect.objectContaining({ Authorization: 'Bearer account-test' })],
    ]);
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [arrived], actionBusy: false });
    expect(setItem).not.toHaveBeenCalled();
  });

  it.each(['CASH', 'CARD'])('confirma entrega %s solo tras llegada y con cuerpo correcto', async paymentMethod => {
    const arrived = { ...detail('o'), status: 'IN_TRANSIT', driverArrivedAtCustomer: '2026-01-01T00:00:00.000Z', paymentMethod };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(arrived))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'DELIVERED', paymentStatus: 'COMPLETED' }))
      .mockResolvedValueOnce(ok([]));
    const { dashboard, updates, setItem } = setup();
    await dashboard.refresh();
    await dashboard.act('o', paymentMethod === 'CASH' ? { action: 'deliver', cashReceived: true } : { action: 'deliver', pin: '1234' });
    expect(fetchMock.mock.calls[2][0]).toBe(`${base}/orders/o/deliver`);
    expect(fetchMock.mock.calls[2][1]?.body).toBe(paymentMethod === 'CASH' ? '{"cashReceived":true}' : '{"pin":"1234"}');
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [] });
    expect(JSON.stringify(updates)).not.toContain('1234');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('bloquea acciones fuera de estado y envíos duplicados mientras hay una solicitud', async () => {
    let resolve!: (response: Response) => void;
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...detail('o'), status: 'IN_TRANSIT' }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    await dashboard.act('o', { action: 'deliver', cashReceived: true });
    await dashboard.act('o', { action: 'arrive' });
    await dashboard.act('other', { action: 'start' });
    const pending = dashboard.act('o', { action: 'start' });
    await dashboard.act('o', { action: 'start' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(updates.at(-1)).toMatchObject({ actionBusy: true, deliveries: [detail('o')] });
    resolve(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    await pending;
    expect(updates.at(-1)).toMatchObject({ actionBusy: false, status: 'ready' });
  });

  it.each([403, 409, 401, 0])('maneja acción fallida %s sin éxito optimista ni reintento automático', async status => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')));
    if (status) fetchMock.mockResolvedValueOnce(new Response('', { status }));
    else fetchMock.mockRejectedValueOnce(new Error('offline'));
    const { dashboard, updates, storage, unauthorized } = setup();
    await dashboard.refresh();
    await dashboard.act('o', { action: 'start' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(updates.at(-1)).toMatchObject({ status: status === 401 ? 'unauthorized' : 'ready', deliveries: status === 401 ? [] : [detail('o')], actionBusy: false });
    if (status === 401) {
      expect(storage.getItem('wingslab_driver_account_session')).toBeNull();
      expect(unauthorized).toHaveBeenCalledTimes(1);
    } else {
      expect(updates.at(-1)?.message).toContain(status === 403 ? 'servidor rechazó' : status === 409 ? 'Actualiza' : 'pudo haberse aplicado');
      await dashboard.act('o', { action: 'start' });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    }
  });

  it('explica un 403 del servidor como falta de autorización, no como error de conexión', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 403 }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(updates.at(-1)).toMatchObject({
      status: 'error',
      message: expect.stringContaining('servidor rechazó esta cuenta'),
    });
  });

  it('no conserva datos de otra sesión cuando una acción pendiente falla', async () => {
    let resolve!: (response: Response) => void;
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const { dashboard, updates, storage, unauthorized } = setup();
    await dashboard.refresh();
    const pending = dashboard.act('o', { action: 'start' });
    storage.setItem('wingslab_driver_account_session', JSON.stringify({ ...session, token: 'new-session' }));
    resolve(new Response('', { status: 503 }));
    expect(await pending).toBe(false);
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], message: expect.stringContaining('sesión cambió') });
    expect(storage.getItem('wingslab_driver_account_session')).toContain('new-session');
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it.each(['refresh', 'claim', 'location'] as const)('un 401 tardío de %s no redirige ni borra la nueva sesión', async operation => {
    let resolve!: (response: Response) => void;
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    if (operation === 'location') {
      fetchMock.mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit));
    }
    fetchMock.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const { dashboard, updates, storage, unauthorized } = setup();
    if (operation === 'location') await dashboard.refresh();
    const pending = operation === 'refresh' ? dashboard.refresh()
      : operation === 'claim' ? dashboard.claim(qr) : dashboard.sendLocation('o', [19, -99]);
    const replacement = { ...session, token: 'new-session' };
    storage.setItem('wingslab_driver_account_session', JSON.stringify(replacement));
    resolve(new Response('', { status: 401 }));
    await pending;
    expect(JSON.parse(storage.getItem('wingslab_driver_account_session')!)).toEqual(replacement);
    expect(unauthorized).not.toHaveBeenCalled();
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], message: expect.stringContaining('sesión cambió') });
  });

  it('permite acciones de nuevo después de actualizar la lista tras un fallo', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }))
      .mockResolvedValueOnce(ok([]));
    const { dashboard } = setup();
    await dashboard.refresh();
    expect(await dashboard.act('o', { action: 'start' })).toBe(false);
    expect(await dashboard.act('o', { action: 'start' })).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await dashboard.refresh();
    expect(await dashboard.act('o', { action: 'start' })).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it('no presenta estado actualizado si la acción responde pero la consulta posterior falla', async () => {
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(detail('o')))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }))
      .mockRejectedValueOnce(new Error('offline'));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    await dashboard.act('o', { action: 'start' });
    expect(updates.at(-1)).toMatchObject({ status: 'error', deliveries: [], actionBusy: false });
  });

  it('comparte ubicaciones del seguimiento autenticado por ID sin guardar coordenadas ni consultar rutas legacy', async () => {
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    const { dashboard, setItem, updates } = setup();
    await dashboard.refresh();
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(true);
    expect(fetchMock.mock.calls[2]).toEqual([`${base}/orders/o/location`, expect.objectContaining({
      method: 'POST', body: '{"coords":[19,-99]}', headers: expect.objectContaining({ Authorization: 'Bearer account-test' }),
    })]);
    expect(setItem).not.toHaveBeenCalled();
    expect(JSON.stringify(updates)).not.toContain('[19,-99]');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('el seguimiento maneja 401 y no envía ubicación para pedidos no activos', async () => {
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockResolvedValueOnce(new Response('', { status: 401 }));
    const { dashboard, storage, unauthorized, updates } = setup();
    await dashboard.refresh();
    expect(await dashboard.sendLocation('other', [19, -99])).toBe(false);
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(storage.getItem('wingslab_driver_account_session')).toBeNull();
    expect(unauthorized).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toMatchObject({ status: 'unauthorized', deliveries: [] });
  });

  it('un fallo temporal del GPS informa el problema sin afirmar que falló la lista', async () => {
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(false);
    expect(updates.at(-1)).toMatchObject({ status: 'ready', deliveries: [transit], locationMessage: expect.stringContaining('ubicación') });
    expect(await dashboard.sendLocation('o', [19, -99])).toBe(true);
    expect(updates.at(-1)).toMatchObject({ status: 'ready', locationMessage: '' });
  });

  it('no publica un conflicto de ubicación retrasado sobre una acción más reciente', async () => {
    const transit = { ...detail('o'), status: 'IN_TRANSIT' };
    let resolve!: (response: Response) => void;
    jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(transit))
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(ok({ id: 'o', status: 'IN_TRANSIT', paymentStatus: 'PENDING' }))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...transit, driverArrivedAtCustomer: '2026-01-01T00:00:00.000Z' }));
    const { dashboard, updates } = setup();
    await dashboard.refresh();
    const pending = dashboard.sendLocation('o', [19, -99]);
    await dashboard.act('o', { action: 'arrive' });
    resolve(new Response('', { status: 409 }));
    await pending;
    expect(updates.at(-1)).toMatchObject({ status: 'ready' });
  });

  it('no acepta PIN para efectivo ni efectivo para otros pagos', async () => {
    const arrived = { ...detail('o'), status: 'IN_TRANSIT', driverArrivedAtCustomer: '2026-01-01T00:00:00.000Z' };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok(arrived))
      .mockResolvedValueOnce(ok([{ id: 'o' }])).mockResolvedValueOnce(ok({ ...arrived, paymentMethod: 'CARD' }));
    const { dashboard } = setup();
    await dashboard.refresh();
    await dashboard.act('o', { action: 'deliver', pin: '1234' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await dashboard.refresh();
    await dashboard.act('o', { action: 'deliver', cashReceived: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
