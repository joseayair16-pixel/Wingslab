import { restaurantOrderLabel } from './restaurant-order-label';

test('usa el consecutivo diario válido', () => {
  expect(restaurantOrderLabel(1)).toBe('Pedido #1');
  expect(restaurantOrderLabel(27)).toBe('Pedido #27');
});

test('no inventa un número cuando falta o es inválido', () => {
  for (const value of [null, undefined, 0, -1, 1.5, NaN]) {
    expect(restaurantOrderLabel(value)).toBe('Pedido (número no disponible)');
  }
});
