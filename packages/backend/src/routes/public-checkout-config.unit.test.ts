import { buildApp } from '../app';

const keys = [
  'WINGSLAB_ENVIRONMENT',
  'WINGSLAB_CHECKOUT_SANDBOX_ROUTES',
  'WINGSLAB_CHECKOUT_RESERVATION_SWEEP',
  'WINGSLAB_CHECKOUT_SANDBOX_CHARGES',
  'WINGSLAB_MP_SANDBOX_ACCESS_TOKEN',
  'WINGSLAB_MP_PUBLIC_KEY',
] as const;
const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));

describe('GET /checkout/config', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
  });
  afterEach(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  afterAll(async () => {
    await app.close();
  });

  it('hides the public key while card charging is not authorized', async () => {
    Object.assign(process.env, {
      WINGSLAB_ENVIRONMENT: 'local',
      WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
      WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
      WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'false',
      WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-configured',
      WINGSLAB_MP_PUBLIC_KEY: 'TEST-public-key',
    });
    const response = await app.inject('/checkout/config');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ success: true, data: { cardPaymentsEnabled: false, publicKey: null } });
  });

  it('exposes card charging capability and public key only with the complete authorized gate', async () => {
    Object.assign(process.env, {
      WINGSLAB_ENVIRONMENT: 'local',
      WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
      WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
      WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'true',
      WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-configured',
      WINGSLAB_MP_PUBLIC_KEY: 'TEST-public-key',
    });
    const response = await app.inject('/checkout/config');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      data: { cardPaymentsEnabled: true, publicKey: 'TEST-public-key' },
    });
  });

  it('fails closed when the public key is not a Mercado Pago test credential', async () => {
    Object.assign(process.env, {
      WINGSLAB_ENVIRONMENT: 'local',
      WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
      WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
      WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'true',
      WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-configured',
      WINGSLAB_MP_PUBLIC_KEY: 'not-a-mercado-pago-key',
    });
    const response = await app.inject('/checkout/config');
    expect(response.json()).toEqual({ success: true, data: { cardPaymentsEnabled: false, publicKey: null } });
  });
});
