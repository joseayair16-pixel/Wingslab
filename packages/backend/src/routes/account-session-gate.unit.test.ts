import { accountSessionGate } from './account-session-gate';

describe('preparatory account session gate', () => {
  it.each([undefined, '', 'false'])('defaults to disabled for %p', value => {
    expect(accountSessionGate(value)).toBe('disabled');
  });

  it.each(['true', '1', 'TRUE', 'enabled', ' false ', null, true, false, 0, {}])(
    'blocks activation for %p',
    value => {
      expect(accountSessionGate(value)).toBe('blocked');
    },
  );
});
