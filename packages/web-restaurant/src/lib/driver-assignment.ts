export type DeliveryAssignment = { orderId: string; driverId: string; driverName: string; status: 'PREPARING' | 'READY' | 'IN_TRANSIT'; claimVersion: string };
export type AssignmentState = { state: 'loading' | 'error' } | { state: 'ready'; assignments: Record<string, DeliveryAssignment> };

export function reassignCapabilityConfirmed(response: unknown): boolean {
  if (!response || typeof response !== 'object' || !('success' in response) || response.success !== true ||
      !('data' in response) || !response.data || typeof response.data !== 'object' || !('enabled' in response.data)) return false;
  return response.data.enabled === true;
}

export async function readReassignCapability(fetchCapability: () => Promise<unknown>): Promise<boolean> {
  try { return reassignCapabilityConfirmed(await fetchCapability()); } catch { return false; }
}

export function isClaimVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function canReassignDriver(order: { id: string; status: string; fulfillmentType?: string; driverId?: string | null; driver?: unknown; supportRestaurantId?: string | null }, state: AssignmentState, uncertain = false): boolean {
  if (state.state !== 'ready' || uncertain) return false;
  const assignment = state.assignments[order.id];
  return !!assignment && isClaimVersion(assignment.claimVersion) &&
    ['PREPARING', 'READY'].includes(order.status) && ['PREPARING', 'READY'].includes(assignment.status) &&
    order.fulfillmentType === 'DELIVERY' && !order.driverId && !order.driver && !order.supportRestaurantId;
}

export function reassignConfirmed(assignment: DeliveryAssignment | undefined, driverId: string, oldVersion: string, returnedVersion?: string): boolean {
  return !!assignment && assignment.driverId === driverId && isClaimVersion(assignment.claimVersion) &&
    assignment.claimVersion !== oldVersion && (!returnedVersion || assignment.claimVersion === returnedVersion);
}

export function releaseConfirmed(response: unknown, orderId: string, assignments: Record<string, DeliveryAssignment> | null): boolean {
  if (!response || typeof response !== 'object' || !('success' in response) || response.success !== true ||
      !('data' in response) || !response.data || typeof response.data !== 'object' ||
      !('orderId' in response.data) || response.data.orderId !== orderId) return false;
  return assignments !== null && !assignments[orderId];
}

export type AssignableDriver = { id: string; status: string; user: { name: string; lastName: string | null; phone: string | null; status: string } };

export function parseAssignableDrivers(response: unknown): AssignableDriver[] {
  if (!response || typeof response !== 'object' || !('success' in response) || response.success !== true ||
      !('data' in response) || !Array.isArray(response.data)) throw new Error('Respuesta de repartidores inválida.');
  const ids = new Set<string>();
  return response.data.filter((driver: unknown): driver is AssignableDriver => {
    if (!driver || typeof driver !== 'object' || !('id' in driver) || typeof driver.id !== 'string' || !driver.id ||
        !('status' in driver) || typeof driver.status !== 'string' || !('user' in driver) ||
        !driver.user || typeof driver.user !== 'object' || !('name' in driver.user) || typeof driver.user.name !== 'string' ||
        !driver.user.name.trim() || !('status' in driver.user) || typeof driver.user.status !== 'string' ||
        !('lastName' in driver.user) || (driver.user.lastName !== null && typeof driver.user.lastName !== 'string') ||
        !('phone' in driver.user) || (driver.user.phone !== null && typeof driver.user.phone !== 'string') || ids.has(driver.id)) {
      throw new Error('Respuesta de repartidores inválida.');
    }
    ids.add(driver.id);
    return driver.status === 'ACTIVE' && driver.user.status === 'ACTIVE';
  });
}

export function parseAssignments(response: unknown): Record<string, DeliveryAssignment> {
  if (!response || typeof response !== 'object' || !('success' in response) || response.success !== true ||
      !('data' in response) || !Array.isArray(response.data)) throw new Error('Respuesta de asignaciones inválida.');
  const result: Record<string, DeliveryAssignment> = Object.create(null);
  for (const item of response.data) {
    if (!item || typeof item.orderId !== 'string' || !item.orderId ||
        typeof item.driverId !== 'string' || !item.driverId ||
        typeof item.driverName !== 'string' || !item.driverName.trim() ||
        !['PREPARING', 'READY', 'IN_TRANSIT'].includes(item.status) || !isClaimVersion(item.claimVersion) || result[item.orderId]) {
      throw new Error('Respuesta de asignaciones inválida.');
    }
    result[item.orderId] = item as DeliveryAssignment;
  }
  return result;
}

export function canAssignDriver(order: { id: string; status: string; fulfillmentType?: string; driverId?: string | null; driver?: unknown; supportRestaurantId?: string | null }, state: AssignmentState, uncertain = false) {
  return state.state === 'ready' && !state.assignments[order.id] && !uncertain &&
    ['PREPARING', 'READY'].includes(order.status) && order.fulfillmentType === 'DELIVERY' &&
    !order.driverId && !order.driver && !order.supportRestaurantId;
}

export type DeliveryQrAvailability = {
  available: boolean;
  showOption: boolean;
  reason: string | null;
};

/**
 * Explica al operador por qué el QR está disponible o no, sin mostrar un botón
 * desactivado sin contexto. Si el pedido todavía no está listo, oculta la opción
 * y guía al siguiente paso; si falta una consulta, la deja visible con el motivo.
 */
export function deliveryQrAvailability({
  order,
  state,
  uncertain = false,
  ticketState,
  ticketAssignment,
}: {
  order: { id: string; status: string; fulfillmentType?: string; driverId?: string | null; driver?: unknown; supportRestaurantId?: string | null };
  state: AssignmentState;
  uncertain?: boolean;
  ticketState?: 'loading' | 'error' | 'ready';
  ticketAssignment?: unknown;
}): DeliveryQrAvailability {
  if (order.fulfillmentType !== 'DELIVERY') {
    return { available: false, showOption: false, reason: 'El código QR solo aplica a pedidos a domicilio.' };
  }
  if (order.supportRestaurantId) {
    return { available: false, showOption: false, reason: 'Este pedido pertenece a una entrega de apoyo.' };
  }
  if (order.status !== 'READY') {
    return {
      available: false,
      showOption: false,
      reason: order.status === 'PREPARING'
        ? 'Primero marca el pedido como listo para habilitar el código QR.'
        : 'El código QR estará disponible cuando el pedido esté listo.',
    };
  }
  const alreadyAssigned = Boolean(order.driverId || order.driver || ticketAssignment) ||
    (state.state === 'ready' && Boolean(state.assignments[order.id]));
  if (alreadyAssigned) {
    return { available: false, showOption: false, reason: 'Este pedido ya tiene un repartidor asignado.' };
  }
  if (ticketState === 'loading' || state.state === 'loading') {
    return { available: false, showOption: true, reason: 'Actualizando asignaciones de reparto…' };
  }
  if (ticketState === 'error' || state.state === 'error') {
    return { available: false, showOption: true, reason: 'No se pudieron consultar las asignaciones. Cierra y vuelve a intentar.' };
  }
  if (uncertain) {
    return { available: false, showOption: true, reason: 'La asignación está pendiente de confirmar. Actualiza los pedidos antes de generar el QR.' };
  }
  return { available: true, showOption: true, reason: null };
}

export function assignmentLabel(order: { id: string; driver?: { user?: { name?: string } } | null; deliveredByRestaurant?: boolean }, state: AssignmentState, uncertain = false): string | null {
  if (uncertain) return 'Asignación no confirmada; consulta al equipo de reparto antes de volver a intentar.';
  if (state.state !== 'ready') return null;
  const assignment = state.assignments[order.id];
  if (assignment) return `Repartidor asignado: ${assignment.driverName}`;
  if (order.driver) return `Repartidor: ${order.driver.user?.name || 'Asignado'}`;
  if (order.deliveredByRestaurant) return 'Reparto propio · sin asignación por cuenta registrada';
  return null;
}
