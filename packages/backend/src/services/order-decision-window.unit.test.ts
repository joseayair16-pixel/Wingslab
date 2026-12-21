import {
  ORDER_DECISION_WINDOW_MS,
  isDecisionWindowExpired,
  resolveDecisionStartMs,
} from './order-decision-window';

describe('ventana de decisión del pedido', () => {
  const nowMs = Date.parse('2026-01-01T12:00:00Z');
  const createdAt = new Date(nowMs - 10 * 60_000);

  it('usa createdAt cuando no hay marcador activo', () => {
    expect(resolveDecisionStartMs(createdAt, null, nowMs)).toBe(createdAt.getTime());
  });

  it('usa el marcador activo cuando es válido y posterior a la creación', () => {
    const activeSince = nowMs - 60_000;
    expect(resolveDecisionStartMs(createdAt, activeSince, nowMs)).toBe(activeSince);
  });

  it('no deja la ventana antes de la creación ni en el futuro', () => {
    expect(resolveDecisionStartMs(createdAt, createdAt.getTime() - 1, nowMs)).toBe(createdAt.getTime());
    expect(resolveDecisionStartMs(createdAt, nowMs + 60_000, nowMs)).toBe(nowMs);
  });

  it('vence en el límite inclusivo de cinco minutos', () => {
    const startMs = nowMs - ORDER_DECISION_WINDOW_MS;
    expect(isDecisionWindowExpired(startMs, nowMs)).toBe(true);
    expect(isDecisionWindowExpired(startMs + 1, nowMs)).toBe(false);
  });
});
