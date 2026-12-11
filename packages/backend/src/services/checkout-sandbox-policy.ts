/**
 * Charge authorization is separate from exposing reservation/status endpoints.
 * All values are injected by the explicit local sandbox configuration; ambient
 * environment variables are never copied into the WingsLab service process.
 */
export function isSandboxCardChargingEnabled(env: Record<string, string | undefined>): boolean {
  const localAuthorization = env.WINGSLAB_ENVIRONMENT === 'local';
  const railwayStagingAuthorization = env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway';
  return (localAuthorization || railwayStagingAuthorization) &&
    env.WINGSLAB_CHECKOUT_SANDBOX_ROUTES === 'true' &&
    env.WINGSLAB_CHECKOUT_RESERVATION_SWEEP === 'true' &&
    env.WINGSLAB_CHECKOUT_SANDBOX_CHARGES === 'true' &&
    (/^TEST-/.test(env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN?.trim() ?? '') ||
      (env.WINGSLAB_ENVIRONMENT === 'local' &&
       env.WINGSLAB_MP_TEST_ACCOUNT_VERIFIED === 'true' &&
       /^APP_USR-/.test(env.WINGSLAB_MP_SANDBOX_ACCESS_TOKEN?.trim() ?? '')));
}
