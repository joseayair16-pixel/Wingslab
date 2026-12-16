import { ApiRequestError } from '@sadel/shared';
import { restaurantAuthenticatedJson, restaurantAuthenticatedRequest } from '../../../web-restaurant/src/lib/restaurant-authenticated-request';
import { RestaurantAuthenticatedTransportProvider, useRestaurantAuthenticatedTransport, useRestaurantRequestJson } from '../../../web-restaurant/src/lib/restaurant-authenticated-context';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createRestaurantSessionV2Http } from '../../../web-restaurant/src/lib/restaurant-session-v2-http';

describe('adaptador de transporte de restaurante', () => {
  it('envía ruta y opciones a v2 sin pasar el token legado', async () => {
    const request = jest.fn().mockResolvedValue(new Response('{}'));
    const init = { method: 'POST', body: '{}' };
    await restaurantAuthenticatedRequest({ request }, '/api', 'legacy', '/panel', init);
    expect(request).toHaveBeenCalledWith('/panel', init);
  });

  it('no recurre a v1 si falla v2', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch');
    const error = new Error('falló v2');
    try {
      await expect(restaurantAuthenticatedRequest({ request: async () => { throw error; } }, '/api', 'legacy', '/panel')).rejects.toBe(error);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      fetcher.mockRestore();
    }
  });

  it('preserva errores HTTP estructurados para los consumidores JSON', async () => {
    const request = jest.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, error: { code: 'CONFLICT', message: 'Conflicto' } }), { status: 409 }));
    await expect(restaurantAuthenticatedJson({ request }, { apiBase: '/api', token: 'legacy', path: '/panel' }))
      .rejects.toMatchObject({ name: 'ApiRequestError', status: 409, code: 'CONFLICT', message: 'Conflicto' } satisfies Partial<ApiRequestError>);
  });

  it('respeta timeout durante la lectura y no reintenta una mutación', async () => {
    jest.useFakeTimers();
    try {
      const request = jest.fn(async (_path: string, init?: RequestInit) => ({
        ok: true, status: 200, text: () => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
      } as Response));
      const pending = restaurantAuthenticatedJson({ request }, { apiBase: '/api', path: '/orders',
        options: { method: 'POST', body: '{}' }, timeoutMs: 25 }).catch(error => error);
      await jest.runAllTimersAsync();
      expect(await pending).toMatchObject({ kind: 'timeout', isTransient: true });
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('usa el cliente legado sin proveedor y la fachada con proveedor', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"data":"v1"}'));
    const request = jest.fn().mockResolvedValue(new Response('{"data":"v2"}'));
    let call: ReturnType<typeof useRestaurantRequestJson> | undefined;
    function Consumer() { call = useRestaurantRequestJson(); return null; }
    try {
      renderToString(React.createElement(Consumer));
      await expect(call!<{ data: string }>({ apiBase: '/api', path: '/test', token: 'legacy', retry: { attempts: 0 } })).resolves.toEqual({ data: 'v1' });
      expect(fetcher).toHaveBeenCalledTimes(1);
      renderToString(React.createElement(RestaurantAuthenticatedTransportProvider, { value: { request } }, React.createElement(Consumer)));
      await expect(call!<{ data: string }>({ apiBase: '/api', path: '/test', token: 'legacy' })).resolves.toEqual({ data: 'v2' });
      expect(request).toHaveBeenCalledWith('/test', expect.objectContaining({ cache: 'no-store' }));
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      fetcher.mockRestore();
    }
  });

  it('permite prop explícita y acepta respuestas JSON vacías', async () => {
    const contextTransport = { request: jest.fn() };
    const override = { request: jest.fn().mockResolvedValue(new Response(null, { status: 204 })) };
    let chosen: typeof override | undefined;
    function Consumer() { chosen = useRestaurantAuthenticatedTransport(override) as typeof override; return null; }
    renderToString(React.createElement(RestaurantAuthenticatedTransportProvider, { value: contextTransport }, React.createElement(Consumer)));
    expect(chosen).toBe(override);
    await expect(restaurantAuthenticatedJson(chosen, { apiBase: '/api', path: '/test' })).resolves.toBeNull();
  });

  it('el proveedor usa el token renovado de la fachada v2, no el token de la prop heredada', async () => {
    let session = { generation: 'g', revision: '1', token: 'old' };
    const fetcher = jest.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      new Headers(init?.headers).get('Authorization') === 'Bearer old'
        ? new Response('{}', { status: 401 })
        : new Response('{"data":"ok"}', { status: 200 }));
    const transport = createRestaurantSessionV2Http({
      apiBase: '/api',
      fetch: fetcher as typeof fetch,
      coordinator: {
        read: () => session,
        sameIdentity: (a, b) => a.generation === b.generation,
        refresh: async () => {
          session = { ...session, revision: '2', token: 'new' };
          return { status: 'refreshed' as const, session };
        },
        closeIfCurrent: async () => false,
        logout: async () => false,
      },
    });
    let call: ReturnType<typeof useRestaurantRequestJson> | undefined;
    function Consumer() { call = useRestaurantRequestJson(); return null; }
    renderToString(React.createElement(RestaurantAuthenticatedTransportProvider, { value: transport }, React.createElement(Consumer)));
    await expect(call!({ apiBase: '/ignored', path: '/test', token: 'legacy' })).resolves.toEqual({ data: 'ok' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer new');
  });
});
