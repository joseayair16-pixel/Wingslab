import { isCardPaymentEnabled, parseCardPaymentConfig } from './card-payment';

describe('card checkout gate', () => {
  it('allows an accepted card checkout only when the backend enables it', () => {
    expect(isCardPaymentEnabled(true, true)).toBe(true);
    expect(isCardPaymentEnabled(false, true)).toBe(false);
    expect(isCardPaymentEnabled(true, false)).toBe(false);
    expect(isCardPaymentEnabled(false, false)).toBe(false);
  });

  it('accepts only a successful config with a Mercado Pago test public key', () => {
    expect(parseCardPaymentConfig({
      success: true,
      data: { cardPaymentsEnabled: true, publicKey: 'TEST-public' },
    })).toEqual({ cardPaymentsEnabled: true, publicKey: 'TEST-public' });
    expect(parseCardPaymentConfig({
      success: true,
      data: { cardPaymentsEnabled: true, publicKey: 'APP_USR-public' },
    })).toEqual({ cardPaymentsEnabled: true, publicKey: 'APP_USR-public' });
    expect(parseCardPaymentConfig({
      success: true,
      data: { cardPaymentsEnabled: false, publicKey: 'TEST-public' },
    })).toEqual({ cardPaymentsEnabled: false, publicKey: null });
    expect(parseCardPaymentConfig({
      success: false,
      data: { cardPaymentsEnabled: true, publicKey: 'TEST-public' },
    })).toEqual({ cardPaymentsEnabled: false, publicKey: null });
    expect(parseCardPaymentConfig({
      success: true,
      data: { cardPaymentsEnabled: true, publicKey: 'invalid' },
    })).toEqual({ cardPaymentsEnabled: false, publicKey: null });
    expect(parseCardPaymentConfig(null)).toEqual({ cardPaymentsEnabled: false, publicKey: null });
  });
});
