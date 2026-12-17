import {
  isSandboxCardChargingEnabled,
  isTestAccountCredentialVerificationAllowed,
  railwayProductionTestCardConfirmed,
} from './checkout-sandbox-policy';

const authorizedSandbox = {
  WINGSLAB_ENVIRONMENT: 'local',
  WINGSLAB_CHECKOUT_SANDBOX_ROUTES: 'true',
  WINGSLAB_CHECKOUT_RESERVATION_SWEEP: 'true',
  WINGSLAB_CHECKOUT_SANDBOX_CHARGES: 'true',
  WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-configured',
};

const railwayProduction = {
  ...authorizedSandbox,
  WINGSLAB_ENVIRONMENT: 'staging',
  WINGSLAB_DEPLOYMENT_TARGET: 'railway',
  WINGSLAB_PROFILE: 'railway',
  WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
  RAILWAY_ENVIRONMENT_NAME: 'production',
  WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: 'production',
  WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'APP_USR-example',
  WINGSLAB_MP_TEST_ACCOUNT_VERIFIED: 'true',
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

  it('requires verified test account identity for APP_USR in local', () => {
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

  it('allows Railway production test card charges only with the exact confirmation and verified test seller', () => {
    expect(railwayProductionTestCardConfirmed(railwayProduction)).toBe(true);
    expect(isSandboxCardChargingEnabled(railwayProduction)).toBe(true);
    expect(isSandboxCardChargingEnabled({ ...railwayProduction, WINGSLAB_MP_TEST_ACCOUNT_VERIFIED: '' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayProduction, WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: 'staging' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayProduction, WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: '' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayProduction, RAILWAY_ENVIRONMENT_NAME: 'production', WINGSLAB_RUNTIME_AUTHORIZED: '' })).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayProduction, WINGSLAB_ENVIRONMENT: 'production' })).toBe(true);
    expect(isSandboxCardChargingEnabled({
      ...railwayProduction,
      WINGSLAB_MP_SANDBOX_ACCESS_TOKEN: 'TEST-production',
    })).toBe(true);
  });

  it('keeps the production confirmation isolated from staging and local authorization', () => {
    const railwayStaging = {
      ...authorizedSandbox,
      WINGSLAB_ENVIRONMENT: 'staging',
      WINGSLAB_DEPLOYMENT_TARGET: 'railway',
      WINGSLAB_PROFILE: 'railway',
      WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
      RAILWAY_ENVIRONMENT_NAME: 'production',
    };
    expect(isSandboxCardChargingEnabled(railwayStaging)).toBe(false);
    expect(isSandboxCardChargingEnabled({ ...railwayStaging, WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: 'production' })).toBe(true);
    expect(isSandboxCardChargingEnabled({
      ...railwayProduction,
      RAILWAY_ENVIRONMENT_NAME: 'staging',
    })).toBe(false);
  });

  it('gates APP_USR startup verification to local or confirmed production test mode', () => {
    expect(isTestAccountCredentialVerificationAllowed(authorizedSandbox)).toBe(true);
    expect(isTestAccountCredentialVerificationAllowed(railwayProduction)).toBe(true);
    expect(isTestAccountCredentialVerificationAllowed({
      ...railwayProduction,
      WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM: '',
    })).toBe(false);
    expect(isTestAccountCredentialVerificationAllowed({
      ...railwayProduction,
      RAILWAY_ENVIRONMENT_NAME: 'staging',
    })).toBe(false);
    expect(isTestAccountCredentialVerificationAllowed({ WINGSLAB_ENVIRONMENT: 'staging' })).toBe(false);
  });
});
