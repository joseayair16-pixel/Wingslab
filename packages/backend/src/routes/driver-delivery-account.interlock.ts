/**
 * Account-scoped delivery routes stay closed in every ordinary runtime.
 *
 * Local launchers require an explicit opt-in and the three QR flags. They are
 * refused for production profiles, for the
 * host profile and for every other role (see config/wingslab.cjs). The flag is
 * an operator declaration, not proof of a disposable database: it does not verify
 * the schema on its own (each request already checks its migration ledger) and
 * it does not protect against a rollback to a binary that predates the claim
 * table. Reassignment additionally requires its own explicit lab opt-in;
 * release additionally requires its own opt-in and legacy-writer declaration.
 */
export function accountDeliverySecurityInterlockSatisfied(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const localLab = env.WINGSLAB_DRIVER_DELIVERY_LAB === '1' &&
    env.WINGSLAB_ENVIRONMENT === 'local' &&
    env.WINGSLAB_PROFILE === 'container' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'reviewed-phase-2b';
  const railwayStaging = env.WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED === '1' &&
    env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_ENVIRONMENT === 'staging' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway';
  return localLab || railwayStaging;
}
