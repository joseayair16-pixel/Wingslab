import { activePushSessionIds, deliverablePushRegistrations } from './notification.service';

const now = Date.parse('2026-12-21T18:00:00.000Z');
const future = new Date(now + 60_000);
const past = new Date(now - 60_000);

describe('filtro de notificaciones por sesión activa', () => {
  it('solo considera sesiones no revocadas y dentro de ambas ventanas', () => {
    const active = activePushSessionIds([
      { id: 'active', expiresAt: future, idleExpiresAt: future, absoluteExpiresAt: future, revokedAt: null },
      { id: 'expires-default', expiresAt: future, idleExpiresAt: null, absoluteExpiresAt: null },
      { id: 'revoked', expiresAt: future, revokedAt: past },
      { id: 'idle-expired', expiresAt: future, idleExpiresAt: past, absoluteExpiresAt: future },
      { id: 'absolute-expired', expiresAt: future, idleExpiresAt: future, absoluteExpiresAt: past },
    ], now);
    expect([...active].sort()).toEqual(['active', 'expires-default']);
  });

  it('nunca entrega registros sin sesión acreditable ni de sesiones cerradas', () => {
    const active = new Set(['session-live']);
    const rows = [
      { id: 'ok', sessionId: 'session-live' },
      { id: 'legacy', sessionId: null },
      { id: 'revoked', sessionId: 'session-revoked' },
      { id: 'missing', sessionId: undefined },
    ];
    expect(deliverablePushRegistrations(rows, active).map(row => row.id)).toEqual(['ok']);
  });
});
