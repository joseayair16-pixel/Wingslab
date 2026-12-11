// Never send the customer pickup credential to restaurant or shared rooms.
// Other PINs have separate delivery contracts and must remain unchanged.
export function restaurantOrderResponse<T extends object>(order: T): Omit<T, 'pickupPin'> & { hasPickupPin?: boolean } {
  const { pickupPin, ...safe } = order as T & { pickupPin?: string | null };
  return {
    ...safe,
    ...(pickupPin !== undefined ? { hasPickupPin: Boolean(pickupPin) } : {}),
  };
}
