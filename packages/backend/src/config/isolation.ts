/** External capabilities are deliberately unavailable throughout Phase 2A. */
export function externalServicesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway' &&
    env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.WINGSLAB_EXTERNAL_SERVICES_ENABLED === 'true' &&
    env.WINGSLAB_EXTERNAL_SERVICES_CONFIRM === 'staging';
}

/** Web Push is separately gated; production requires its own exact confirmation. */
export function railwayProductionWebPushConfirmed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.RAILWAY_ENVIRONMENT_NAME === 'production' &&
    env.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM === 'production';
}

export function webPushEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const localAuthorization = env.WINGSLAB_RUNTIME_AUTHORIZED === 'reviewed-phase-2b' &&
    env.WINGSLAB_NETWORK_ATTESTED === 'yes';
  const railwayProfile = env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway';
  const railwayStagingAuthorization = railwayProfile &&
    env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.RAILWAY_ENVIRONMENT_NAME !== 'production' &&
    env.WINGSLAB_WEB_PUSH_PRODUCTION_CONFIRM !== 'production';
  const railwayAuthorization = (railwayProfile && railwayProductionWebPushConfirmed(env)) ||
    railwayStagingAuthorization;
  return env.WINGSLAB_WEB_PUSH_ENABLED === 'true' &&
    env.WINGSLAB_CONFIGURED === 'yes' &&
    (localAuthorization || railwayAuthorization) &&
    Boolean(env.WINGSLAB_WEB_PUSH_PUBLIC_KEY && env.WINGSLAB_WEB_PUSH_PRIVATE_KEY && env.WINGSLAB_WEB_PUSH_CONTACT);
}

/** Retry delivery is separately opt-in to avoid replaying an existing queue on startup. */
export function webPushRetryJobEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return webPushEnabled(env) && env.WINGSLAB_WEB_PUSH_RETRY_JOB_ENABLED === 'true';
}

/**
 * Five-minute order review timeout for Railway production services that keep
 * the staging feature profile (required by the QR/driver delivery gates).
 * Requires an explicit opt-in and the real Railway production environment.
 */
export function railwayOrderReviewTimeoutEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway' &&
    env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.RAILWAY_ENVIRONMENT_NAME === 'production' &&
    env.WINGSLAB_ORDER_REVIEW_TIMEOUT_ENABLED === 'true';
}

/** First-party schedule enforcement, limited to the isolated reviewed runtime. */
export function restaurantHoursJobEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WINGSLAB_RUNTIME_AUTHORIZED === 'reviewed-phase-2b' &&
      env.WINGSLAB_PROFILE === 'container') ||
    (env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway' &&
      env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
      env.WINGSLAB_PROFILE === 'railway' &&
      env.WINGSLAB_ENVIRONMENT === 'staging');
}

export function assertExternalOperationAllowed(): void {
  throw new Error('[WingsLab] External operations are blocked in Phase 2A.');
}

export function assertAdministrativeOperationAllowed(): never {
  throw new Error('[WingsLab] Administrative operation blocked: verified resource identity and explicit operation authorization are not implemented yet. --confirm does not authorize execution.');
}

export function assertJobsDisabled(requested: boolean): void {
  if (requested) throw new Error('[WingsLab] A global jobs switch is not supported; use the explicit Railway production job allowlist.');
}
