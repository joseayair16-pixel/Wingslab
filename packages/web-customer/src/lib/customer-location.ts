export type CustomerLocation = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  address?: string;
  ts?: number;
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export const CUSTOMER_LOCATION_KEY = 'userLocation';

// El formulario de checkout usa coordenadas del Zócalo como centinela cuando
// todavía no hay una dirección real. Nunca deben usarse para calcular distancia.
export const FALLBACK_MAP_LATITUDE = 19.4326;
export const FALLBACK_MAP_LONGITUDE = -99.1332;

function toCoordinate(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return Number.NaN;
}

/** Valida coordenadas reales (descarta NaN, fuera de rango y 0,0). */
export function parseCustomerCoordinates(
  latitude: unknown,
  longitude: unknown,
): { latitude: number; longitude: number } | null {
  const lat = toCoordinate(latitude);
  const lng = toCoordinate(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { latitude: lat, longitude: lng };
}

export function isFallbackMapCoordinates(latitude: number, longitude: number): boolean {
  return (
    Math.abs(latitude - FALLBACK_MAP_LATITUDE) < 1e-4 &&
    Math.abs(longitude - FALLBACK_MAP_LONGITUDE) < 1e-4
  );
}

/** Coordenadas utilizables como ubicación real del comensal (rechaza el centinela del mapa). */
export function customerLocationFromCoordinates(
  latitude: unknown,
  longitude: unknown,
): { latitude: number; longitude: number } | null {
  const coords = parseCustomerCoordinates(latitude, longitude);
  if (!coords || isFallbackMapCoordinates(coords.latitude, coords.longitude)) return null;
  return coords;
}

export function parseCustomerLocation(value: unknown): CustomerLocation | null {
  let raw = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const coords = customerLocationFromCoordinates(record.latitude, record.longitude);
  if (!coords) return null;

  const location: CustomerLocation = { ...coords };
  if (typeof record.accuracy === 'number' && Number.isFinite(record.accuracy)) {
    location.accuracy = record.accuracy;
  }
  if (typeof record.address === 'string' && record.address.trim()) {
    location.address = record.address.trim();
  }
  if (typeof record.ts === 'number' && Number.isFinite(record.ts)) {
    location.ts = record.ts;
  }
  return location;
}

export function readCustomerLocation(storage: StorageLike | null | undefined): CustomerLocation | null {
  if (!storage) return null;
  try {
    return parseCustomerLocation(storage.getItem(CUSTOMER_LOCATION_KEY));
  } catch {
    return null;
  }
}

export function writeCustomerLocation(
  storage: StorageLike | null | undefined,
  location: CustomerLocation,
): void {
  if (!storage) return;
  try {
    storage.setItem(CUSTOMER_LOCATION_KEY, JSON.stringify(location));
  } catch {
    /* Almacenamiento no disponible. */
  }
}
