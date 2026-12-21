export const ORDER_DECISION_WINDOW_MS = 5 * 60_000;
// Stored in the existing tracking ledger so a reload cannot reset the clock.
export const ORDER_DECISION_STARTED = 'El restaurante está revisando tu pedido.';
export const ORDER_DECISION_ELIGIBLE = 'Pedido incluido en la cola de revisión WingsLab.';

/**
 * Instante en el que arranca la ventana de cinco minutos para la cabeza de la
 * cola. El marcador `active-since` de Redis manda cuando existe (se fija al
 * entrar a la cola o al promoverse), se acota para no quedar antes de la
 * creación ni en el futuro por desfase de reloj, y si falta se usa `createdAt`.
 */
export function resolveDecisionStartMs(createdAt: Date, activeSinceMs: number | null, nowMs = Date.now()): number {
  const createdAtMs = createdAt.getTime();
  if (activeSinceMs === null || !Number.isFinite(activeSinceMs)) return createdAtMs;
  return Math.min(nowMs, Math.max(createdAtMs, activeSinceMs));
}

export function isDecisionWindowExpired(startMs: number, nowMs = Date.now()): boolean {
  return nowMs >= startMs + ORDER_DECISION_WINDOW_MS;
}
