import fs from 'node:fs';
import path from 'node:path';

const page = fs.readFileSync(path.resolve(__dirname, '../app/page.tsx'), 'utf8');

test('el panel inicia siempre en el dashboard y no restaura la última pestaña', () => {
  expect(page).toContain("useState<RestaurantPortalSection>('dashboard')");
  expect(page).not.toContain("window.localStorage.getItem('restaurantActiveSection')");
  expect(page).not.toContain("window.localStorage.setItem('restaurantActiveSection'");
  expect(page).toContain("window.localStorage.removeItem('restaurantActiveSection')");
});

test('los deep links de notificaciones siguen abriendo el pedido correspondiente', () => {
  expect(page).toContain("params.get('orderId')");
  expect(page).toContain('navigateToOrder(orderId)');
});
