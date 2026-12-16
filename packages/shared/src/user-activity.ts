/**
 * Signal for the session idle window, not an authorization decision.
 * Network polls, socket events and visibility changes are intentionally ignored.
 */
export const USER_ACTIVITY_WINDOW_MS = 20 * 60 * 1000;

export function createUserActivityTracker(now: () => number = Date.now) {
  let lastInteraction: number | null = null;
  return {
    record: () => { lastInteraction = now(); },
    isRecent: () => {
      const current = now();
      return lastInteraction !== null && current >= lastInteraction &&
        current - lastInteraction <= USER_ACTIVITY_WINDOW_MS;
    },
  };
}

const tracker = createUserActivityTracker();
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const record = (event: Event) => {
    // Synthetic events must not masquerade as user activity.
    if (event.isTrusted) tracker.record();
  };
  for (const name of ['pointerdown', 'keydown', 'touchstart'] as const) {
    window.addEventListener(name, record, { passive: true, capture: true });
  }
}

export function hasRecentUserActivity(): boolean {
  return tracker.isRecent();
}
