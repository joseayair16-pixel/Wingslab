export const CUSTOMER_PUSH_PROMPT_SNOOZE_KEY = 'sadel.customer.pushPrompt.snooze.v1';
export const CUSTOMER_PUSH_PROMPT_SNOOZE_MS = 30 * 60 * 1000;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function isCustomerPushPromptPath(pathname: string | null | undefined): boolean {
  const path = pathname || '/';
  return !path.startsWith('/reparto') && !path.startsWith('/terminos') && !path.startsWith('/privacidad');
}

export function readCustomerPushPromptSnooze(
  storage: StorageLike | null,
  userId: string,
  now = Date.now(),
): number {
  if (!storage || !userId) return 0;
  try {
    const raw = storage.getItem(CUSTOMER_PUSH_PROMPT_SNOOZE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { userId?: unknown; until?: unknown };
    if (parsed.userId !== userId || typeof parsed.until !== 'number' || !Number.isFinite(parsed.until)) return 0;
    return parsed.until > now ? parsed.until : 0;
  } catch {
    return 0;
  }
}

export function snoozeCustomerPushPrompt(
  storage: StorageLike | null,
  userId: string,
  now = Date.now(),
): number {
  const until = now + CUSTOMER_PUSH_PROMPT_SNOOZE_MS;
  if (!storage || !userId) return until;
  try {
    storage.setItem(CUSTOMER_PUSH_PROMPT_SNOOZE_KEY, JSON.stringify({ userId, until }));
  } catch {
    // Storage may be unavailable; the in-memory state still avoids reopening in this render.
  }
  return until;
}

export function clearCustomerPushPromptSnooze(storage: StorageLike | null): void {
  try {
    storage?.removeItem(CUSTOMER_PUSH_PROMPT_SNOOZE_KEY);
  } catch {
    // noop
  }
}

export function shouldShowCustomerPushPrompt(params: {
  hasCustomerSession: boolean;
  ready: boolean;
  subscribed: boolean;
  supported: boolean;
  pathname: string | null | undefined;
  blockedByOtherDialog: boolean;
  snoozedUntil: number;
  now?: number;
}): boolean {
  const now = params.now ?? Date.now();
  return params.hasCustomerSession &&
    params.ready &&
    !params.subscribed &&
    params.supported &&
    !params.blockedByOtherDialog &&
    isCustomerPushPromptPath(params.pathname) &&
    params.snoozedUntil <= now;
}
