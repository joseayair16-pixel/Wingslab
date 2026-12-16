import { ApiRequestError, getApiErrorMessage, requestJson } from '@sadel/shared';

/** Contrato compatible con createRestaurantSessionV2Http. La página debe
 * inyectar la misma fachada en todos los consumidores al activar v2. */
export interface RestaurantAuthenticatedTransport {
  request(path: string, init?: RequestInit): Promise<Response>;
}

/** Conserva el cliente legado íntegro hasta que se inyecte la fachada v2. */
export async function restaurantAuthenticatedJson<T>(
  transport: RestaurantAuthenticatedTransport | undefined,
  params: Parameters<typeof requestJson>[0],
): Promise<T> {
  if (!transport) return requestJson<T>(params);
  const headers = new Headers(params.options?.headers);
  if (params.options?.body != null && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const controller = new AbortController();
  const externalSignal = params.options?.signal;
  const abort = () => controller.abort();
  if (externalSignal?.aborted) abort();
  else externalSignal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, params.timeoutMs ?? 15000));
  try {
    const response = await transport.request(params.path, { ...params.options, headers, signal: controller.signal, cache: params.options?.cache ?? 'no-store' });
    const rawBody = await response.text();
    const payload = rawBody ? JSON.parse(rawBody) : null;
    if (!response.ok || payload?.success === false) {
      const status = response.status;
      const kind = status === 401 ? 'auth' : status === 403 ? 'forbidden' : status >= 500 ? 'server' : status === 400 || status === 404 || status === 422 ? 'validation' : status >= 409 && status < 500 ? 'business' : 'unknown';
      throw new ApiRequestError({
        message: getApiErrorMessage(payload, params.fallbackMessage || 'No se pudo completar la solicitud.'),
        code: typeof payload?.error?.code === 'string' ? payload.error.code : undefined,
        status, kind, isTransient: status >= 500,
      });
    }
    return payload as T;
  } catch (error) {
    if (timedOut) throw new ApiRequestError({ message: 'La solicitud excedio el tiempo esperado.', kind: 'timeout', isTransient: true });
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abort);
  }
}

/** Sin fachada conserva v1; nunca recurre a v1 si la fachada v2 falla. */
export function restaurantAuthenticatedRequest(
  transport: RestaurantAuthenticatedTransport | undefined,
  apiBase: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  if (transport) return transport.request(path, init);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(apiBase + path, { ...init, headers });
}
