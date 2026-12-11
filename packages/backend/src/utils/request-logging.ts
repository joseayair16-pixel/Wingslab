export type RequestLifecycleLogLevel = 'info' | 'warn' | 'error' | null;

/** Keep routine successful-request logs out of production without muting domain audit logs. */
export function requestLifecycleLogLevel(environment: string, statusCode: number): RequestLifecycleLogLevel {
  if (environment !== 'production') return 'info';
  if (statusCode >= 500) return 'error';
  if (statusCode >= 400) return 'warn';
  return null;
}
