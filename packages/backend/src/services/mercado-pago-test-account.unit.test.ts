import { verifyMercadoPagoTestAccount } from './mercado-pago-test-account';

afterEach(() => jest.restoreAllMocks());

test('only accepts a successfully authenticated test account', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ tags: ['test_user'] })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ tags: [] })))
    .mockResolvedValueOnce(new Response('{}', { status: 401 }))
    .mockRejectedValueOnce(new Error('network'));
  await expect(verifyMercadoPagoTestAccount('fixture')).resolves.toBe(true);
  await expect(verifyMercadoPagoTestAccount('fixture')).resolves.toBe(false);
  await expect(verifyMercadoPagoTestAccount('fixture')).resolves.toBe(false);
  await expect(verifyMercadoPagoTestAccount('fixture')).resolves.toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
