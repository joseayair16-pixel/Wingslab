import { assignmentLabel, canAssignDriver, canReassignDriver, deliveryQrAvailability, parseAssignableDrivers, parseAssignments, readReassignCapability, reassignCapabilityConfirmed, reassignConfirmed, releaseConfirmed, type AssignmentState } from './driver-assignment';

test('release requiere acuse válido y actualización sin asignación; una ausencia aislada no confirma', () => {
  const receipt = { success: true, data: { orderId: 'order' } };
  expect(releaseConfirmed(receipt, 'order', {})).toBe(true);
  expect(releaseConfirmed(null, 'order', {})).toBe(false);
  expect(releaseConfirmed(receipt, 'other', {})).toBe(false);
  expect(releaseConfirmed(receipt, 'order', null)).toBe(false);
  expect(releaseConfirmed(receipt, 'order', { order: { orderId: 'order', driverId: 'd', driverName: 'D', status: 'READY', claimVersion: '00000000-0000-4000-8000-000000000001' } })).toBe(false);
});

describe('asignaciones autoritativas', () => {
  const order = { id: 'order', status: 'PREPARING', fulfillmentType: 'DELIVERY' };
  const empty: AssignmentState = { state: 'ready', assignments: {} };
  const claim = { orderId: 'order', driverId: 'driver', driverName: 'Ana Pérez', status: 'PREPARING', claimVersion: '8e2a094e-b124-4429-9f84-a9e1e5d46112' };
  it('solo habilita reasignación con capacidad explícita y exitosa', () => {
    expect(reassignCapabilityConfirmed({ success: true, data: { enabled: true } })).toBe(true);
    for (const response of [null, {}, { success: false, data: { enabled: true } }, { success: true, data: { enabled: false } }, { success: true, data: { enabled: 'true' } }, { success: true, data: null }]) {
      expect(reassignCapabilityConfirmed(response)).toBe(false);
    }
  });
  it('oculta la capacidad ante errores de red o autenticación', async () => {
    expect(await readReassignCapability(async () => { throw new Error('404'); })).toBe(false);
    expect(await readReassignCapability(async () => { throw new Error('401'); })).toBe(false);
    expect(await readReassignCapability(async () => ({ success: true, data: { enabled: true } }))).toBe(true);
  });

  it('muestra y bloquea el claim leído después de una recarga', () => {
    const state: AssignmentState = { state: 'ready', assignments: parseAssignments({ success: true, data: [claim] }) };
    expect(assignmentLabel(order, state)).toBe('Repartidor asignado: Ana Pérez');
    expect(canAssignDriver(order, state)).toBe(false);
  });
  it('falla cerrado durante carga, errores y resultados inciertos', () => {
    expect(canAssignDriver(order, { state: 'loading' })).toBe(false);
    expect(canAssignDriver(order, { state: 'error' })).toBe(false);
    expect(canAssignDriver(order, empty, true)).toBe(false);
    expect(assignmentLabel(order, empty, true)).toContain('no confirmada');
    expect(assignmentLabel(order, { state: 'loading' }, true)).toContain('no confirmada');
    expect(assignmentLabel(order, { state: 'error' }, true)).toContain('no confirmada');
    expect(assignmentLabel(order, { state: 'error' })).toBeNull();
  });
  it('no interpreta reparto propio como prueba de un claim', () => {
    expect(assignmentLabel({ id: 'order', deliveredByRestaurant: true }, empty)).toContain('sin asignación');
    expect(canAssignDriver({ ...order, deliveredByRestaurant: true } as typeof order, empty)).toBe(true);
  });
  it('solo permite pedidos elegibles con lista cargada', () => {
    expect(canAssignDriver(order, empty)).toBe(true);
    expect(canAssignDriver({ ...order, status: 'READY' }, empty)).toBe(true);
    for (const status of ['PENDING', 'CONFIRMED', 'IN_TRANSIT', 'DELIVERED']) expect(canAssignDriver({ ...order, status }, empty)).toBe(false);
    expect(canAssignDriver({ ...order, fulfillmentType: 'PICKUP' }, empty)).toBe(false);
    expect(canAssignDriver({ ...order, driverId: 'driver' }, empty)).toBe(false);
    expect(canAssignDriver({ ...order, supportRestaurantId: 'otro' }, empty)).toBe(false);
  });
  it('rechaza respuestas incompletas, duplicadas o con estado desconocido', () => {
    for (const response of [
      null, { success: false, data: [] }, { success: true, data: {} },
      { success: true, data: [{ ...claim, driverName: '' }] },
      { success: true, data: [{ ...claim, status: 'CANCELLED' }] },
      { success: true, data: [{ ...claim, claimVersion: 'invalid' }] },
      { success: true, data: [{ ...claim, claimVersion: undefined }] },
      { success: true, data: [claim, claim] },
    ]) expect(() => parseAssignments(response)).toThrow();
  });
  it('solo permite consultar cambios con claim vigente y pedido elegible', () => {
    const state: AssignmentState = { state: 'ready', assignments: parseAssignments({ success: true, data: [claim] }) };
    expect(canReassignDriver(order, state)).toBe(true);
    expect(canReassignDriver({ ...order, status: 'READY' }, state)).toBe(true);
    expect(canReassignDriver({ ...order, status: 'IN_TRANSIT' }, state)).toBe(false);
    expect(canReassignDriver({ ...order, fulfillmentType: 'PICKUP' }, state)).toBe(false);
    expect(canReassignDriver({ ...order, driverId: 'other' }, state)).toBe(false);
    expect(canReassignDriver(order, state, true)).toBe(false);
    expect(canReassignDriver(order, { state: 'loading' })).toBe(false);
    expect(canReassignDriver(order, empty)).toBe(false);
    expect(assignmentLabel(order, state, true)).toContain('no confirmada');
  });
  it('solo confirma cambio con destino y versión rotada verificados', () => {
    const old = parseAssignments({ success: true, data: [claim] }).order;
    const updated = { ...old, driverId: 'new', claimVersion: 'b5cd01a1-2f62-4e54-9897-cf1303d0c173' };
    expect(reassignConfirmed(updated, 'new', old.claimVersion, updated.claimVersion)).toBe(true);
    expect(reassignConfirmed(old, 'new', old.claimVersion)).toBe(false);
    expect(reassignConfirmed({ ...updated, claimVersion: old.claimVersion }, 'new', old.claimVersion)).toBe(false);
    expect(reassignConfirmed(updated, 'new', old.claimVersion, old.claimVersion)).toBe(false);
    expect(reassignConfirmed(undefined, 'new', old.claimVersion)).toBe(false);
  });
});

describe('repartidores seleccionables', () => {
  const driver = { id: 'driver', status: 'ACTIVE', user: { name: 'Ana', lastName: null, phone: null, status: 'ACTIVE' } };
  it('incluye solo cuentas y usuarios activos', () => {
    expect(parseAssignableDrivers({ success: true, data: [driver, { ...driver, id: 'other', status: 'INACTIVE' }, { ...driver, id: 'third', user: { ...driver.user, status: 'INACTIVE' } }] })).toEqual([driver]);
  });
  it('rechaza respuestas incompletas o con identidades duplicadas', () => {
    for (const data of [null, [driver, driver], [{ ...driver, user: null }], [{ ...driver, user: { ...driver.user, name: '' } }]]) {
      expect(() => parseAssignableDrivers({ success: true, data })).toThrow();
    }
    expect(() => parseAssignableDrivers({ success: false, data: [] })).toThrow();
  });
});

describe('disponibilidad y motivo del código QR', () => {
  const empty: AssignmentState = { state: 'ready', assignments: {} };
  const base = { id: 'order', status: 'READY', fulfillmentType: 'DELIVERY' };

  it('oculta el QR mientras el pedido no está listo y explica el siguiente paso', () => {
    const result = deliveryQrAvailability({ order: { ...base, status: 'PREPARING' }, state: empty });
    expect(result.available).toBe(false);
    expect(result.showOption).toBe(false);
    expect(result.reason).toContain('listo');
  });

  it('habilita el QR solo cuando el pedido está listo, sin repartidor y con asignaciones cargadas', () => {
    expect(deliveryQrAvailability({ order: base, state: empty })).toEqual({ available: true, showOption: true, reason: null });
    expect(deliveryQrAvailability({ order: { ...base, driverId: 'driver' }, state: empty }).showOption).toBe(false);
    expect(deliveryQrAvailability({ order: { ...base, status: 'PREPARING' }, state: { state: 'loading' } }).showOption).toBe(false);
  });

  it('deja visible el botón con motivo mientras carga o falla la consulta de asignaciones', () => {
    const loading = deliveryQrAvailability({ order: base, state: { state: 'loading' } });
    expect(loading.available).toBe(false);
    expect(loading.showOption).toBe(true);
    expect(loading.reason).toContain('Actualizando');
    const failed = deliveryQrAvailability({ order: base, state: { state: 'error' } });
    expect(failed.showOption).toBe(true);
    expect(failed.reason).toContain('No se pudieron');
    const ticketLoading = deliveryQrAvailability({ order: base, state: empty, ticketState: 'loading' });
    expect(ticketLoading.showOption).toBe(true);
    expect(ticketLoading.reason).toContain('Actualizando');
  });

  it('explica cuando ya hay repartidor, es entrega de apoyo o no es a domicilio', () => {
    expect(deliveryQrAvailability({ order: { ...base, driverId: 'driver' }, state: empty }).reason).toContain('repartidor asignado');
    expect(deliveryQrAvailability({ order: base, state: empty, ticketAssignment: { orderId: 'order' } }).reason).toContain('repartidor asignado');
    expect(deliveryQrAvailability({ order: { ...base, supportRestaurantId: 'support' }, state: empty }).reason).toContain('apoyo');
    expect(deliveryQrAvailability({ order: { ...base, fulfillmentType: 'PICKUP' }, state: empty }).reason).toContain('domicilio');
  });
});
