import { scheduledPanelReviewMessage } from './scheduled-panel-review';

test('explica las dos causas e invita a una decisión manual', () => {
  expect(scheduledPanelReviewMessage('OPENING_UNKNOWN')).toMatch(/apertura original.*acepta o rechaza manualmente/);
  expect(scheduledPanelReviewMessage('HISTORY_INSUFFICIENT')).toMatch(/historial de apertura es insuficiente.*acepta o rechaza manualmente/);
  expect(scheduledPanelReviewMessage(null)).toBeNull();
});
