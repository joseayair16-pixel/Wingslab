// El socket proporciona la notificación inmediata; este sondeo recupera eventos perdidos.
export function startDriverArrivalPolling(
  check: () => Promise<void>,
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
  timers: Pick<Window, 'setTimeout' | 'clearTimeout'>,
) {
  let stopped = false;
  let inFlight = false;
  let pending = false;
  let timer: number | undefined;

  const clearTimer = () => {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
  };
  const run = async () => {
    if (stopped || doc.visibilityState !== 'visible') return;
    clearTimer();
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    try {
      await check();
    } catch {
      // Un fallo transitorio no debe detener el sondeo ni producir un rechazo sin manejar.
    } finally {
      inFlight = false;
      if (!stopped && doc.visibilityState === 'visible') {
        if (pending) {
          pending = false;
          void run();
        } else {
          timer = timers.setTimeout(() => void run(), 30_000);
        }
      }
    }
  };
  const onVisibility = () => {
    clearTimer();
    pending = false;
    if (doc.visibilityState === 'visible') void run();
  };
  doc.addEventListener('visibilitychange', onVisibility);
  void run();
  return () => {
    stopped = true;
    clearTimer();
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
