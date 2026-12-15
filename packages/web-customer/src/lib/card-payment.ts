/** Card checkout is available only in the explicitly enabled sandbox and when accepted by the restaurant. */
export function isCardPaymentEnabled(sandboxFlag: string | undefined, restaurantAcceptsCard: boolean): boolean {
  return sandboxFlag === 'true' && restaurantAcceptsCard;
}
