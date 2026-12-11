import { canClearPaidCart } from './card-checkout-draft';

describe('paid cart ownership', () => {
  const draft = { userId: 'customer-a', cartSnapshot: '[{"id":"one"}]' };

  it('allows clearing only the original cart for the original customer', () => {
    expect(canClearPaidCart(draft, 'customer-a', draft.cartSnapshot)).toBe(true);
    expect(canClearPaidCart(draft, 'customer-b', draft.cartSnapshot)).toBe(false);
    expect(canClearPaidCart(draft, undefined, draft.cartSnapshot)).toBe(false);
    expect(canClearPaidCart(draft, 'customer-a', '[{"id":"two"}]')).toBe(false);
  });
});
