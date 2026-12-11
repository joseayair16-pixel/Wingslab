import { hashDriverRefreshToken, newDriverRefreshToken } from './driver-session-token';

describe('driver refresh token primitives', () => {
  it('generates distinct canonical 256-bit opaque tokens and stores only their hashes', () => {
    const tokens = Array.from({ length: 100 }, newDriverRefreshToken);
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      expect(hashDriverRefreshToken(token)).toMatch(/^[a-f0-9]{64}$/);
      expect(hashDriverRefreshToken(token)).toBe(hashDriverRefreshToken(token));
      expect(hashDriverRefreshToken(token)).not.toContain(token);
    }
  });

  it('rejects malformed and non-canonical encodings', () => {
    for (const token of [null, {}, '', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}!`, `${'A'.repeat(42)}B`]) {
      expect(hashDriverRefreshToken(token)).toBeNull();
    }
  });
});
