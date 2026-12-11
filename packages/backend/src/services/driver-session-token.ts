import { createHash, randomBytes } from 'node:crypto';

// Opaque bearer secret: never store the value itself in the session ledger.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newDriverRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDriverRefreshToken(token: unknown): string | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  // Reject non-canonical base64url representations of the same 32 bytes.
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== token) return null;
  return createHash('sha256').update(bytes).digest('hex');
}
