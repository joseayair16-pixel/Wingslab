export type RoutePoint = { lat: number; lng: number };
export type IncomingRoute = { distanceMeters: number; path: RoutePoint[] };

const ROUTE_TIMEOUT_MS = 8_000;
const RETRY_DELAYS_MS = [700, 1800];

function waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Ruta cancelada'));
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new Error('Ruta cancelada'));
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
}

/** Retry transient Maps/route failures without requiring a manual click. */
export async function loadIncomingRoute(
  loadMaps: () => Promise<any>,
  origin: RoutePoint,
  destination: RoutePoint,
  signal: AbortSignal,
  onMapsReady?: (google: any) => void,
): Promise<{ google: any; route: IncomingRoute }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (signal.aborted) throw new Error('Ruta cancelada');
    try {
      const google = await loadMaps();
      if (signal.aborted) throw new Error('Ruta cancelada');
      if (!google) throw new Error('No se pudo cargar Google Maps. Comprueba la conexión o la configuración de Maps.');
      onMapsReady?.(google);
      const route = await fetchIncomingRoute(google, origin, destination);
      if (signal.aborted) throw new Error('Ruta cancelada');
      return { google, route };
    } catch (error) {
      if (signal.aborted) throw error;
      lastError = error;
      if (attempt < RETRY_DELAYS_MS.length) await waitForRetry(RETRY_DELAYS_MS[attempt], signal);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('No se pudo calcular la ruta.');
}

function withTimeout<T>(operation: PromiseLike<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tiempo de espera de Google Maps agotado')), ROUTE_TIMEOUT_MS);
    Promise.resolve(operation).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function validRoute(distance: unknown, path: unknown): IncomingRoute | null {
  if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0) return null;
  return { distanceMeters: distance, path: Array.isArray(path) ? path : [] };
}

/** Both methods return road distance; neither substitutes straight-line distance. */
export async function fetchIncomingRoute(google: any, origin: RoutePoint, destination: RoutePoint): Promise<IncomingRoute> {
  let modernError: unknown;
  try {
    const { Route } = await withTimeout<any>(google.maps.importLibrary('routes'));
    const { routes } = await withTimeout<any>(Route.computeRoutes({
      origin, destination, travelMode: 'DRIVING', routingPreference: 'TRAFFIC_UNAWARE',
      computeAlternativeRoutes: false, polylineQuality: 'OVERVIEW', language: 'es', region: 'mx',
      fields: ['distanceMeters', 'path'],
    }));
    const result = validRoute(routes?.[0]?.distanceMeters, routes?.[0]?.path);
    if (result) return result;
    throw new Error('Google Routes no devolvió distancia');
  } catch (error) {
    modernError = error;
  }

  // Some projects have Directions API enabled but not the newer Routes API.
  try {
    let DirectionsService = google.maps.DirectionsService;
    if (!DirectionsService && google.maps.importLibrary) {
      const library = await withTimeout<any>(google.maps.importLibrary('routes'));
      DirectionsService = library.DirectionsService || google.maps.DirectionsService;
    }
    if (!DirectionsService) throw new Error('DirectionsService no disponible');
    const response = await withTimeout<any>(new DirectionsService().route({ origin, destination, travelMode: 'DRIVING' }));
    const route = response.routes?.[0];
    const legs = route?.legs;
    const distances = legs?.map((leg: any) => leg.distance?.value);
    const distance = distances?.length && distances.every((value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
      ? distances.reduce((sum: number, value: number) => sum + value, 0) : undefined;
    const result = validRoute(distance, route?.overview_path);
    if (result) return result;
    throw new Error('Google Directions no devolvió distancia');
  } catch (legacyError) {
    console.warn('[WingsLab] No se pudo calcular la ruta con Google Routes ni Directions.', { modernError, legacyError });
    throw new Error('No se pudo calcular la ruta. Revisa la conexión y la configuración de Google Maps.');
  }
}
