import { getWingslabApiUrl } from '@sadel/shared';
import { DriverAuthError, ensureDriverSession, readDriverSession, sameDriverSession, type DriverSession } from './driver-session';

/** El servidor, no este cliente, verifica la firma, el rol y el scope de la sesión. */
export class DriverDeliveryError extends Error {
  constructor(
    public readonly kind: 'unauthorized' | 'forbidden' | 'conflict' | 'network' | 'unavailable' | 'http' | 'invalid-response' | 'invalid-input',
    public readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'DriverDeliveryError';
  }
}

export type DriverDeliveryDetail = {
  id: string;
  claimVersion?: string;
  orderReference: string;
  dailyCounter: number | null;
  status: string;
  driverArrivedAtCustomer: string | null;
  totalAmount: number;
  deliveryFee: number;
  paymentMethod: string;
  paymentStatus: string;
  deliveryAddress: Record<string, unknown> | null;
  notes: string | null;
  items: unknown[];
  restaurant: { name: string; phone: string | null; address: string | null; latitude: number | null; longitude: number | null };
  customer: { name: string; lastName: string | null; phone: string | null };
};

export type DriverDeliveryAction =
  | { action: 'start' | 'arrive' }
  | { action: 'location'; coords: [number, number] }
  | { action: 'deliver'; pin: string; cashReceived?: never }
  | { action: 'deliver'; cashReceived: true; pin?: never };

export type AvailableDriverDelivery = {
  id: string;
  orderReference: string;
  status: 'PREPARING' | 'READY';
  dailyCounter: number | null;
  neighborhood: string | null;
  city: string | null;
  restaurantLatitude: number | null;
  restaurantLongitude: number | null;
  createdAt: string | null;
  cashToCollect: number | null;
  customerName: string | null;
  preparationDeadlineAt: string | null;
  deliveryDistanceKm: number | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
};

type DriverDeliveryActionResult = { id: string; status: string; paymentStatus: string };

const basePath = '/wingslab/driver/delivery';
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nullableString = (value: unknown) => value === null || typeof value === 'string';
const nullableNumber = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));
const idValid = (id: string) => id.length > 0 && id.length <= 200 && id !== '.' && id !== '..';
const versionValid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const invalidResponse = () => new DriverDeliveryError('invalid-response', null, 'Respuesta de reparto inválida.');
const invalidInput = () => new DriverDeliveryError('invalid-input', null, 'Datos de reparto inválidos.');

async function request(session: DriverSession, path: string, body?: object): Promise<unknown> {
  if (session?.refreshToken) {
    try {
      session = await ensureDriverSession(localStorage, session);
    } catch (error) {
      if (error instanceof DriverAuthError && error.status === 401) throw new DriverDeliveryError('unauthorized', 401, 'Sesión inválida o expirada.');
      throw new DriverDeliveryError('network', null, 'No se pudo renovar la sesión. Comprueba tu conexión.');
    }
  }
  if (!session?.token || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
    throw new DriverDeliveryError('unauthorized', 401, 'Sesión expirada. Inicia sesión de nuevo.');
  }
  let response: Response;
  try {
    response = await fetch(`${getWingslabApiUrl().replace(/\/$/, '')}${basePath}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${session.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
  } catch {
    throw new DriverDeliveryError('network', null, 'No se pudo conectar con el servicio de reparto.');
  }
  if (!response.ok) {
    if (response.status === 400) {
      let code = '';
      try {
        const body: unknown = await response.json();
        if (object(body) && object(body.error) && typeof body.error.code === 'string') code = body.error.code;
      } catch { /* Keep the safe generic error. */ }
      const messages: Record<string, string> = {
        INVALID_PIN: 'El PIN de entrega no coincide. Pide al cliente el código vigente.',
        CASH_CONFIRMATION_REQUIRED: 'Confirma primero que recibiste el efectivo.',
        CLAIM_VERSION_REQUIRED: 'La asignación cambió. Actualiza la entrega antes de continuar.',
        INVALID_PARAMS: 'No se pudo validar la acción solicitada.',
      };
      throw new DriverDeliveryError('http', 400, messages[code] || 'No se pudo completar la acción. Revisa los datos y actualiza la entrega.');
    }
    if (response.status === 401) {
      // A different tab may have rotated while this request was in flight.
      // Never retry a mutation automatically or invalidate that newer token.
      const latest = session.refreshToken ? readDriverSession(localStorage) : null;
      if (latest && sameDriverSession(latest, session) && latest.token !== session.token) {
        throw new DriverDeliveryError('network', null, 'La sesión se renovó. Actualiza antes de volver a intentar.');
      }
      throw new DriverDeliveryError('unauthorized', 401, 'Sesión inválida o expirada.');
    }
    if (response.status === 403) throw new DriverDeliveryError('forbidden', 403, 'El servidor no autorizó esta cuenta de reparto.');
    if (response.status === 409) throw new DriverDeliveryError('conflict', 409, 'El reparto cambió o no permite esta operación. Actualiza su estado.');
    if (response.status === 404 || response.status === 503) {
      // Un 404 también puede indicar un pedido inaccesible: no asumir la causa.
      throw new DriverDeliveryError('unavailable', response.status, 'El reparto o el servicio no está disponible.');
    }
    throw new DriverDeliveryError('http', response.status, 'No se pudo completar la operación de reparto.');
  }
  let result: unknown;
  try { result = await response.json(); } catch { throw invalidResponse(); }
  if (!object(result) || result.success !== true || !('data' in result)) throw invalidResponse();
  return result.data;
}

function orderPath(id: string): string {
  if (!idValid(id)) throw invalidInput();
  return `/orders/${encodeURIComponent(id)}`;
}

/** El token QR se utiliza únicamente en el cuerpo de esta solicitud; no se guarda. */
export async function claimDriverDelivery(session: DriverSession, qrToken: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(qrToken)) throw invalidInput();
  const data = await request(session, '/claim', { token: qrToken });
  if (!object(data) || typeof data.orderId !== 'string' || !idValid(data.orderId)) throw invalidResponse();
  return data.orderId;
}

/** La API devuelve únicamente IDs activos, sin filtro de fecha. */
export async function listDriverDeliveries(session: DriverSession): Promise<string[]> {
  const data = await request(session, '/orders');
  if (!Array.isArray(data) || data.some(row => !object(row) || typeof row.id !== 'string' || !idValid(row.id))) {
    throw invalidResponse();
  }
  return data.map(row => row.id as string);
}

/** Resumen limitado: solo el nombre y la zona, sin dirección completa ni contacto. */
export async function listAvailableDriverDeliveries(session: DriverSession): Promise<AvailableDriverDelivery[]> {
  const data = await request(session, '/available');
  if (!Array.isArray(data) || data.some(row => !object(row) || typeof row.id !== 'string' ||
      !idValid(row.id) || typeof row.orderReference !== 'string' || !row.orderReference.trim() ||
      (row.status !== 'PREPARING' && row.status !== 'READY')) ||
      new Set(data.map(row => row.id)).size !== data.length) throw invalidResponse();
  return data.map(row => ({
    id: row.id as string, orderReference: row.orderReference as string, status: row.status as 'PREPARING' | 'READY',
    dailyCounter: typeof row.dailyCounter === 'number' && Number.isSafeInteger(row.dailyCounter) && row.dailyCounter > 0 ? row.dailyCounter : null,
    neighborhood: typeof row.neighborhood === 'string' && row.neighborhood.trim() ? row.neighborhood.trim() : null,
    city: typeof row.city === 'string' && row.city.trim() ? row.city.trim() : null,
    restaurantLatitude: typeof row.restaurantLatitude === 'number' && Number.isFinite(row.restaurantLatitude) && Math.abs(row.restaurantLatitude) <= 90 ? row.restaurantLatitude : null,
    restaurantLongitude: typeof row.restaurantLongitude === 'number' && Number.isFinite(row.restaurantLongitude) && Math.abs(row.restaurantLongitude) <= 180 ? row.restaurantLongitude : null,
    createdAt: typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt)) ? row.createdAt : null,
    cashToCollect: typeof row.cashToCollect === 'number' && Number.isFinite(row.cashToCollect) && row.cashToCollect >= 0 ? row.cashToCollect : null,
    customerName: typeof row.customerName === 'string' && row.customerName.trim() ? row.customerName.trim() : null,
    preparationDeadlineAt: typeof row.preparationDeadlineAt === 'string' && Number.isFinite(Date.parse(row.preparationDeadlineAt)) ? row.preparationDeadlineAt : null,
    deliveryDistanceKm: typeof row.deliveryDistanceKm === 'number' && Number.isFinite(row.deliveryDistanceKm) && row.deliveryDistanceKm >= 0 ? row.deliveryDistanceKm : null,
    paymentMethod: typeof row.paymentMethod === 'string' ? row.paymentMethod : null,
    paymentStatus: typeof row.paymentStatus === 'string' ? row.paymentStatus : null,
  }));
}

export async function claimAvailableDriverDelivery(session: DriverSession, id: string): Promise<void> {
  const data = await request(session, `${orderPath(id)}/claim`, {});
  if (!object(data) || data.orderId !== id) throw invalidResponse();
}

/** Solo confirmaciones auditadas de esta cuenta, en el día del restaurante. */
export async function getDriverDeliveryCountToday(session: DriverSession): Promise<number> {
  const data = await request(session, '/count-today');
  if (!object(data) || typeof data.count !== 'number' || !Number.isSafeInteger(data.count) || data.count < 0) throw invalidResponse();
  return data.count;
}

export type DriverHistoryEntry = { orderId: string; orderReference: string | null; dailyCounter: number | null; confirmedAt: string };
export type DriverHistoryPage = { items: DriverHistoryEntry[]; nextCursor: string | null };
export type DriverHistoryPeriod = 'day' | 'week' | 'month';
export type DriverHistorySummary = { period: DriverHistoryPeriod; count: number; start: string; end: string };

export async function getDriverDeliveryHistorySummary(session: DriverSession, period: DriverHistoryPeriod): Promise<DriverHistorySummary> {
  if (!['day', 'week', 'month'].includes(period)) throw invalidInput();
  const data = await request(session, `/history/summary?${new URLSearchParams({ period })}`);
  const validDate = (value: unknown): value is string => typeof value === 'string' &&
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
  if (!object(data) || data.period !== period || typeof data.count !== 'number' ||
      !Number.isSafeInteger(data.count) || data.count < 0 || !validDate(data.start) ||
      !validDate(data.end) || Date.parse(data.start) >= Date.parse(data.end)) throw invalidResponse();
  return { period, count: data.count, start: data.start, end: data.end };
}

/** El servidor limita el historial a entregas confirmadas de la cuenta autenticada. */
export async function listDriverDeliveryHistory(session: DriverSession, cursor?: string): Promise<DriverHistoryPage> {
  if (cursor !== undefined && (!cursor || cursor.length > 2048)) throw invalidInput();
  const query = `?${new URLSearchParams({ limit: '20', ...(cursor === undefined ? {} : { cursor }) })}`;
  const data = await request(session, `/history${query}`);
  if (!object(data) || !Array.isArray(data.items) ||
      !(data.nextCursor === null || (typeof data.nextCursor === 'string' && data.nextCursor.length > 0 && data.nextCursor.length <= 2048)) ||
      data.items.some(row => !object(row) || typeof row.orderId !== 'string' || !idValid(row.orderId) ||
        !nullableString(row.orderReference) ||
        !(row.dailyCounter === null || (Number.isSafeInteger(row.dailyCounter) && (row.dailyCounter as number) >= 0)) ||
        typeof row.confirmedAt !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(row.confirmedAt) || !Number.isFinite(Date.parse(row.confirmedAt))) ||
      new Set(data.items.map(row => row.orderId)).size !== data.items.length) throw invalidResponse();
  return { items: data.items.map(row => ({ orderId: row.orderId, orderReference: row.orderReference, dailyCounter: row.dailyCounter, confirmedAt: row.confirmedAt })), nextCursor: data.nextCursor };
}

export async function getDriverDelivery(session: DriverSession, id: string): Promise<DriverDeliveryDetail> {
  const data = await request(session, orderPath(id));
  if (!object(data) || ('claimVersion' in data && !versionValid(data.claimVersion)) || data.id !== id || typeof data.orderReference !== 'string' ||
      typeof data.status !== 'string' || typeof data.paymentMethod !== 'string' ||
      typeof data.paymentStatus !== 'string' || !nullableNumber(data.dailyCounter) ||
      !nullableString(data.driverArrivedAtCustomer) || !nullableString(data.notes) ||
      typeof data.totalAmount !== 'number' || !Number.isFinite(data.totalAmount) ||
      typeof data.deliveryFee !== 'number' || !Number.isFinite(data.deliveryFee) || !Array.isArray(data.items) ||
      !object(data.restaurant) || typeof data.restaurant.name !== 'string' ||
      !nullableString(data.restaurant.phone) || !nullableString(data.restaurant.address) ||
      !nullableNumber(data.restaurant.latitude) || !nullableNumber(data.restaurant.longitude) ||
      !object(data.customer) || typeof data.customer.name !== 'string' ||
      !nullableString(data.customer.lastName) || !nullableString(data.customer.phone) ||
      (data.deliveryAddress !== null && !object(data.deliveryAddress))) throw invalidResponse();
  return data as DriverDeliveryDetail;
}

export async function actOnDriverDelivery(
  session: DriverSession, id: string, command: DriverDeliveryAction, claimVersion?: string,
): Promise<DriverDeliveryActionResult> {
  const path = orderPath(id);
  if (claimVersion !== undefined && !versionValid(claimVersion)) throw invalidInput();
  let body: object;
  switch (command.action) {
    case 'start':
    case 'arrive':
      body = {};
      break;
    case 'location':
      if (!Array.isArray(command.coords) || command.coords.length !== 2 ||
          !command.coords.every(Number.isFinite) || Math.abs(command.coords[0]) > 90 || Math.abs(command.coords[1]) > 180) throw invalidInput();
      body = { coords: command.coords };
      break;
    case 'deliver':
      if (command.cashReceived === true) body = { cashReceived: true };
      else if (typeof command.pin === 'string' && command.pin.length > 0) body = { pin: command.pin };
      else throw invalidInput();
      break;
    default:
      throw invalidInput();
  }
  const data = await request(session, `${path}/${command.action}`, { ...body, ...(claimVersion === undefined ? {} : { claimVersion }) });
  if (!object(data) || data.id !== id || typeof data.status !== 'string' || typeof data.paymentStatus !== 'string') throw invalidResponse();
  return { id: data.id, status: data.status, paymentStatus: data.paymentStatus };
}

export async function driverReleaseCapability(session: DriverSession): Promise<boolean> {
  const data = await request(session, '/release-capability');
  if (!object(data) || typeof data.enabled !== 'boolean') throw invalidResponse();
  return data.enabled;
}

export async function releaseDriverDelivery(session: DriverSession, id: string, expectedVersion: string): Promise<void> {
  if (!versionValid(expectedVersion)) throw invalidInput();
  const data = await request(session, `${orderPath(id)}/release`, { expectedVersion });
  if (!object(data) || data.orderId !== id) throw invalidResponse();
}
