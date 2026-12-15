export type ScheduledPanelReview = 'OPENING_UNKNOWN' | 'HISTORY_INSUFFICIENT';

export function scheduledPanelReviewMessage(reason: ScheduledPanelReview | null | undefined): string | null {
  if (reason === 'OPENING_UNKNOWN') return 'No se conoce la apertura original de este pedido programado. Revísalo y acepta o rechaza manualmente.';
  if (reason === 'HISTORY_INSUFFICIENT') return 'El historial de apertura es insuficiente para este pedido programado. Revísalo y acepta o rechaza manualmente.';
  return null;
}
