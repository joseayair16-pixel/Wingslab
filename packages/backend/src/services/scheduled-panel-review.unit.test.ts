import { scheduledPanelReviews } from './scheduled-panel-review';
import { getOperationalWindow } from './restaurant-operational-history';

jest.mock('./restaurant-operational-history', () => ({ getOperationalWindow: jest.fn() }));

const now = new Date('2026-01-01T12:30:00Z');
const opening = new Date('2026-01-01T12:00:00Z');
const scheduledDeliveryAt = new Date('2026-01-01T13:00:00Z');
const order = (id: string, overrides: object = {}) => ({
  id, restaurantId: 'r', status: 'PENDING', scheduledDeliveryAt, scheduledShiftOpensAt: opening, ...overrides,
});

beforeEach(() => jest.resetAllMocks());

test('señala solo pendientes propios sin apertura o sin cobertura, sin modificar pedidos', async () => {
  const db = { orderTracking: { findMany: jest.fn().mockResolvedValue([{ orderId: 'released' }]) } };
  (getOperationalWindow as jest.Mock).mockResolvedValueOnce({ covered: false, wasOpen: null })
    .mockResolvedValueOnce({ covered: true, wasOpen: false });
  const result = await scheduledPanelReviews(db as never, 'r', [
    order('legacy', { scheduledShiftOpensAt: null }), order('gap'), order('covered'),
    order('released'), order('future', { scheduledShiftOpensAt: new Date('2026-01-01T12:20:00Z') }),
    order('other', { restaurantId: 'other' }), order('active', { status: 'PREPARING' }),
    order('normal', { scheduledDeliveryAt: null }),
  ], now);
  expect(Object.fromEntries(result)).toEqual({ legacy: 'OPENING_UNKNOWN', gap: 'HISTORY_INSUFFICIENT' });
  expect(getOperationalWindow).toHaveBeenCalledTimes(2);
  expect(db.orderTracking.findMany).toHaveBeenCalledTimes(1);
});

test('un fallo al consultar historial conserva una advertencia y no toma decisiones', async () => {
  const db = { orderTracking: { findMany: jest.fn().mockRejectedValue(new Error('unavailable')) } };
  (getOperationalWindow as jest.Mock).mockRejectedValue(new Error('unavailable'));
  const result = await scheduledPanelReviews(db as never, 'r', [order('legacy', { scheduledShiftOpensAt: null }), order('gap')], now);
  expect(Object.fromEntries(result)).toEqual({ legacy: 'OPENING_UNKNOWN', gap: 'HISTORY_INSUFFICIENT' });
});
