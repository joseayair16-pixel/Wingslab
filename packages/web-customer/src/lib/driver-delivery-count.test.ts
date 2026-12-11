import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { getDriverDeliveryCountToday } from './driver-delivery-account';

jest.mock('@sadel/shared', () => ({ getWingslabApiUrl: () => 'https://api.example.test/api' }));
const session = { token: 'test-token', expiresAt: Date.now() + 3600000 };
afterEach(() => { jest.restoreAllMocks(); });

describe('conteo auditado del panel', () => {
  it('consulta sin caché con la sesión y acepta cero', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, data: { count: 0 } })));
    expect(await getDriverDeliveryCountToday(session)).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.test/api/wingslab/driver/delivery/count-today', expect.objectContaining({
      headers: { Authorization: 'Bearer test-token' }, cache: 'no-store', credentials: 'omit',
    }));
  });
  it.each([-1, 1.5, '2', null])('rechaza un conteo inválido: %s', async count => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true, data: { count } })));
    await expect(getDriverDeliveryCountToday(session)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
  it('no convierte fallos de servicio en cero', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 503 }));
    await expect(getDriverDeliveryCountToday(session)).rejects.toMatchObject({ kind: 'unavailable' });
  });
});
