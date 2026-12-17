/**
 * Charge authorization is separate from exposing reservation/status endpoints.
 * Local values come from the explicit local sandbox configuration. Railway
 * production test card payments require a separate exact confirmation and,
 * for APP_USR credentials, a verified Mercado Pago test seller account.
 */
export function railwayProductionTestCardConfirmed(env: Record<string, string | undefined>): boolean {
  return env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.RAILWAY_ENVIRONMENT_NAME === 'production' &&
    env.WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM === 'production';
}

/** Startup identity verification for APP_USR credentials is limited to local and confirmed production test mode. */
export function isTestAccountCredentialVerificationAllowed(env: Record<string, string | undefined>): boolean {
  return env.WINGSLAB_ENVIRONMENT === 'local' ||
    (railwayProductionTestCardConfirmed(env) &&
      (env.WINGSLAB_ENVIRONMENT === 'staging' || env.WINGSLAB_ENVIRONMENT === 'production'));
}

export function isSandboxCardChargingEnabled(env: Record<string, string | undefined>): boolean {
  const localAuthorization = env.WINGSLAB_ENVIRONMENT === 'local';
  const railwayProfile = env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway';
  const railwayStagingAuthorization = railwayProfile &&
    env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.RAILWAY_ENVIRONMENT_NAME !== 'production' &&
    env.WINGSLAB_CHECKOUT_PRODUCTION_CONFIRM !== 'production';
  const railwayProductionAuthorization = railwayProfile &&
    railwayProductionTestCardConfirmed(env) &&
    (env.WINGSLAB_ENVIRONMENT === 'staging' || env.WINGSLAB_ENVIRONMENT === 'production');
  const authorization = localAuthorization || railwayStagingAuthorization || railwayProductionAuthorization;
  const token = env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN?.trim() ?? '';
  const testToken = /^TEST-/.test(token);
  const verifiedTestAccount = env.WINGSLAB_MP_TEST_ACCOUNT_VERIFIED === 'true' && /^APP_USR-/.test(token);
  return authorization &&
    env.WINGSLAB_CHECKOUT_SANDBOX_ROUTES === 'true' &&
    env.WINGSLAB_CHECKOUT_RESERVATION_SWEEP === 'true' &&
    env.WINGSLAB_CHECKOUT_SANDBOX_CHARGES === 'true' &&
    (testToken ||
      ((localAuthorization || railwayProductionAuthorization) && verifiedTestAccount));
}
