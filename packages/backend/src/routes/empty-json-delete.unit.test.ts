import { buildApp } from '../app';

describe('DELETE con Content-Type JSON y cuerpo vacío', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ enableJobs: false, enableRateLimit: false, enableSocketIO: false });
    await app.ready();
  });

  afterAll(async () => { await app.close(); });

  it('no falla con FST_ERR_CTP_EMPTY_JSON_BODY al eliminar una campaña sin cuerpo', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: '/restaurant-panel/campanas/be35fc0b-9cf5-4001-ad3d-e88d5a84add2',
      headers: { 'content-type': 'application/json' },
    });

    expect(response.body).not.toContain('FST_ERR_CTP_EMPTY_JSON_BODY');
    // Sin sesión debe llegar a autenticación (401), no a validación del cuerpo (400).
    expect(response.statusCode).toBe(401);
  });
});
