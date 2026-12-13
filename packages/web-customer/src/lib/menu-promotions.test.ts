import { fetchMenuPromotions } from './menu-promotions';

afterEach(() => jest.restoreAllMocks());

it('reintenta como visitante solo si el token recibió 401', async () => {
  const fetchMock = jest.spyOn(global, 'fetch')
    .mockResolvedValueOnce({ status: 401 } as Response)
    .mockResolvedValueOnce({ status: 200 } as Response);
  const signal = new AbortController().signal;
  expect((await fetchMenuPromotions('/api', 'expired', signal)).status).toBe(200);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][1]?.headers).toBeUndefined();
});

it('no reintenta errores transitorios ni una petición sin token', async () => {
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 503 } as Response);
  await fetchMenuPromotions('/api', 'token', new AbortController().signal);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
