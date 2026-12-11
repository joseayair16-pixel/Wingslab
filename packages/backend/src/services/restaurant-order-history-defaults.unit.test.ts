import { historyQuerySchema } from './restaurant-order-history';

test('los valores por defecto de paginación siguen siendo números válidos', () => {
  const result = historyQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-02' });
  expect(result.success).toBe(true);
  if (result.success) expect(result.data).toMatchObject({ page: 1, limit: 25 });
});
