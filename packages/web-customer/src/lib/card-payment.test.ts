import { isCardPaymentEnabled } from './card-payment';

describe('sandbox card checkout gate', () => {
  it('allows an accepted card checkout only when the public sandbox flag is explicitly true', () => {
    expect(isCardPaymentEnabled('true', true)).toBe(true);
    expect(isCardPaymentEnabled(undefined, true)).toBe(false);
    expect(isCardPaymentEnabled('false', true)).toBe(false);
    expect(isCardPaymentEnabled('TRUE', true)).toBe(false);
    expect(isCardPaymentEnabled('true', false)).toBe(false);
  });
});
