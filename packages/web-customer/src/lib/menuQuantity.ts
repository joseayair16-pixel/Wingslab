import type { CartItem } from '../store/cartStore';

/** Match the storefront's hydrated, restaurant-scoped sum, including variants. */
export function menuProductQuantity(
  state: { restaurantId: string | null; items: CartItem[] },
  mounted: boolean,
  restaurantId: string,
  productId: string,
): number {
  if (!mounted || state.restaurantId !== restaurantId) return 0;
  return state.items.reduce((sum, item) => sum + (item.productId === productId ? item.quantity : 0), 0);
}
