import {
  railwayOrderReviewTimeoutEnabled,
  restaurantHoursJobEnabled,
  webPushRetryJobEnabled,
} from '../config/isolation';

/** Capability inventory, independent from cron registration and domain logic. */
export const JOB_GROUPS = {
  orderLifecycle: ['orderTimeout', 'orderReviewTimeout', 'restaurantHours', 'pickupReady', 'ownDeliveryTimeout'],
  notifications: ['driverPickupAlert', 'stuckOrder', 'customerPickupReminder',
    'customerArrivalReminder', 'overduePreparation', 'scheduledDeliveryReminder', 'notificationRetry', 'orderRing'],
  maintenance: ['cleanupPushSubscriptions'],
  externalStorage: ['cleanupOrphanMedia'],
} as const;
export type JobName = typeof JOB_GROUPS[keyof typeof JOB_GROUPS][number];
export type JobSelection = Partial<Record<JobName, boolean>>;
export type JobStarters = Record<JobName, () => unknown>;

/** Commercial order lifecycle and customer-service jobs; excludes external/maintenance jobs. */
export const PRODUCTION_COMMERCIAL_JOBS = [
  'orderTimeout',
  'orderReviewTimeout',
  'restaurantHours',
  'pickupReady',
  'ownDeliveryTimeout',
  'driverPickupAlert',
  'stuckOrder',
  'customerPickupReminder',
  'customerArrivalReminder',
  'overduePreparation',
  'scheduledDeliveryReminder',
  'orderRing',
] as const satisfies readonly JobName[];

const PRODUCTION_JOBS_ENV = 'WINGSLAB_PRODUCTION_JOBS';
const PRODUCTION_JOBS_CONFIRM_ENV = 'WINGSLAB_PRODUCTION_JOBS_CONFIRM';

function parseProductionJobAllowlist(env: NodeJS.ProcessEnv): ReadonlySet<JobName> | null {
  const isRailwayProduction = env.WINGSLAB_DEPLOYMENT_TARGET === 'railway' &&
    env.WINGSLAB_PROFILE === 'railway' &&
    env.WINGSLAB_ENVIRONMENT === 'production' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'railway';
  const namesValue = env[PRODUCTION_JOBS_ENV];
  const confirmation = env[PRODUCTION_JOBS_CONFIRM_ENV];

  if (!isRailwayProduction) {
    if (namesValue !== undefined || confirmation !== undefined) {
      throw new Error('[WingsLab] Production job settings are only valid in the authorized Railway production profile.');
    }
    return null;
  }
  if (namesValue === undefined && confirmation === undefined) return new Set();
  if (confirmation !== 'production' || namesValue === undefined || !namesValue.trim()) {
    throw new Error('[WingsLab] Railway production jobs require a non-empty allowlist and WINGSLAB_PRODUCTION_JOBS_CONFIRM=production.');
  }

  const names = namesValue.split(',').map(name => name.trim());
  if (names.some(name => !name) || new Set(names).size !== names.length ||
      names.some(name => !(PRODUCTION_COMMERCIAL_JOBS as readonly string[]).includes(name))) {
    throw new Error('[WingsLab] Railway production job allowlist contains an unknown, duplicate, or non-commercial job.');
  }
  return new Set(names as JobName[]);
}

export function configuredJobSelection(env: NodeJS.ProcessEnv = process.env): JobSelection {
  const productionAllowlist = parseProductionJobAllowlist(env);
  if (productionAllowlist !== null) {
    return Object.fromEntries([...productionAllowlist].map(name => [name, true])) as JobSelection;
  }
  const localOrderReviewTimeout = env.WINGSLAB_PROFILE === 'container' &&
    env.WINGSLAB_RUNTIME_AUTHORIZED === 'reviewed-phase-2b';
  return {
    ...(webPushRetryJobEnabled(env) ? { notificationRetry: true } : {}),
    ...(restaurantHoursJobEnabled(env) ? { restaurantHours: true } : {}),
    ...((localOrderReviewTimeout || railwayOrderReviewTimeoutEnabled(env))
      ? { orderReviewTimeout: true }
      : {}),
  };
}

export function validateJobSelection(
  requested: JobSelection = {},
  env: NodeJS.ProcessEnv = process.env,
): Readonly<Record<JobName, boolean>> {
  const names = Object.values(JOB_GROUPS).flat() as JobName[];
  const productionAllowlist = parseProductionJobAllowlist(env);
  for (const [name, enabled] of Object.entries(requested)) {
    if (!names.includes(name as JobName) || typeof enabled !== 'boolean') throw new Error('[WingsLab] Invalid job selection.');
    if (!enabled) continue;
    if (productionAllowlist !== null) {
      if (!productionAllowlist.has(name as JobName)) {
        throw new Error(`[WingsLab] Job ${name} is not in the explicit Railway production allowlist.`);
      }
    } else if (!(
      (name === 'notificationRetry' && webPushRetryJobEnabled(env)) ||
      (name === 'restaurantHours' && restaurantHoursJobEnabled(env)) ||
      (name === 'orderReviewTimeout' && (
        (env.WINGSLAB_PROFILE === 'container' && env.WINGSLAB_RUNTIME_AUTHORIZED === 'reviewed-phase-2b') ||
        railwayOrderReviewTimeoutEnabled(env)
      ))
    )) {
      throw new Error(`[WingsLab] Job ${name} is not authorized for this runtime.`);
    }
  }
  return Object.freeze(Object.fromEntries(names.map(name => [name, requested[name] === true])) as Record<JobName, boolean>);
}

export function startSelectedJobs(requested: JobSelection, starters: JobStarters, env?: NodeJS.ProcessEnv): void {
  const selection = validateJobSelection(requested, env); // Entire plan validated before any starter.
  for (const name of Object.keys(selection) as JobName[]) if (selection[name]) starters[name]();
}
