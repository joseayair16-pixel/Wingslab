import { isSandboxCardChargingEnabled } from './checkout-sandbox-policy';

const authorizedSandbox = {
  WINGSLAB_ENVIRONMENT: 'local',
  WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
  WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
  WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'true',
  WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-configured',
};

describe('sandbox card charging authorization', () => {
  it('requires every explicit sandbox gate and a configured private token', () => {
    expect(isSandboxCardChargingEnabled(authorizedSandbox)).toBe(true);
    for (const key of Object.keys(authorizedSandbox)) {
      const disabled = { ...authorizedSandbox, [key]: '' };
      expect(isSandboxCardChargingEnabled(disabled)).toBe(false);
    }
  });

  it('fails closed for absent, partial, or non-true authorization', () => {
    expect(isSandboxCardChargingEnabled({ ...authorizedSandbox, WINGSLAB_ENVIRONMENT: 'production' })).toBe(false);
    expect(isSandboxCardChargingEnabled({})).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...authorizedSandbox, WINGSLAB_CHECKOUT_SANDBOX_CHARGES: '1' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...authorizedSandbox, WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'false' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...authorizedSandbox, WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'APP_USR-configured' })).toBe(false);
  });

  it('requires verified test account identity for APP_USR in local only', () => {
    const candidate = { ...authorizedSandbox, WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'APP_USR-example' };
    expect(isSandboxCardChargingEnabled(candidate)).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...candidate, WINGSLAB_MP_TEST_ACCOUNT_VERIFIED: 'true' })).toBe(true);
    expect(isSandboxCardChargingEnabled({ ...candidate, WINGSLAB_MP_TEST_ACCOUNT_VERIFIED: 'true', WINGSLAB_ENVIRONMENT: 'production' })).toBe(false);
  });

  it('permits only explicitly configured TEST credentials on the Railway staging profile', () => {
    const railwayStaging = {
      ...authorizedSandbox,
      WINGSLAB_ENVIRONMENT: 'staging',
      WINGSLAB_DEPLOYMENT_TARGET: 'railway',
      WINGSLAB_PROFILE: 'railway',
      WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
    };
    expect(isSandboxCardChargingEnabled(railwayStaging)).toBe(true);
    expect(isSandboxCardChargingEnabled({ ...railwayStaging, WINGSLAB_ENVIRONMENT: 'production' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayStaging, WINGSLAB_RUNTIME_AUTHORIZED: '' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayStaging, WINGSLAB_PROFILE: 'container' })).toBe(false);
  });
});
