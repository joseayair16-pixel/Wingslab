/**
 * Preparatory gate only. Nothing in the current HTTP stack calls this module.
 * Enabling the requested mode alone must never activate an incomplete rollout.
 */
export type AccountSessionGate = 'disabled' | 'blocked';

export function accountSessionGate(requested: unknown): AccountSessionGate {
  // There is deliberately no "enabled" state until the migration, all HTTP and
  // socket consumers, password writers, cleanup and concurrency tests are ready.
  // Unexpected configuration fails closed rather than silently opting in.
  return requested === undefined || requested === '' || requested === 'false'
    ? 'disabled'
    : 'blocked';
}
