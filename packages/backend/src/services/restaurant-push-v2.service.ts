import { z } from 'zod';
import { withPushRegistrationFence } from './push-registration-fence.service';

const revision = z.string().regex(/^(0|[1-9][0-9]{0,18})$/).refine(v => BigInt(v) < 9223372036854775807n);
const common = {
  token: z.string().min(1).max(4096),
  operationId: z.string().uuid(),
  expectedRevision: revision,
};
const mutationSchema = z.discriminatedUnion('action', [
  z.object({ ...common, action: z.literal('register'), platform: z.string().min(1).max(50),
    appVersion: z.number().int().nonnegative().max(1_000_000).nullable() }).strict(),
  z.object({ ...common, action: z.literal('remove') }).strict(),
]);

/**
 * Unmounted internal API, not a complete protocol. Authentication must supply
 * the principal from a verified restaurant account-session token, never body
 * fields. Legacy writers and removers are NOT fenced by this function.
 */
export async function mutateRestaurantPushV2(
  principal: { userId: string; sessionId: string; role: string },
  body: unknown,
) {
  const parsed = mutationSchema.safeParse(body);
  if (!parsed.success) return { status: 'invalid' } as const;
  if (principal.role !== 'RESTAURANT' || !principal.userId ||
      !z.string().uuid().safeParse(principal.sessionId).success) return { status: 'unauthorized' } as const;
  const data = parsed.data;
  // Canonical, server-constructed payload; retries must be byte-for-byte equivalent.
  const payload = data.action === 'register'
    ? JSON.stringify([data.action, data.platform, data.appVersion])
    : JSON.stringify([data.action]);
  return withPushRegistrationFence({
    kind: 'fcm', identifier: data.token, userId: principal.userId,
    sessionId: principal.sessionId, operationId: data.operationId,
    expectedRevision: data.expectedRevision, payload, tombstone: data.action === 'remove',
    requiredRole: 'RESTAURANT',
  }, async tx => {
    if (data.action === 'register') {
      // Stable across retries. A replay does not execute this callback.
      const association = { userId: principal.userId, platform: data.platform,
        appVersion: data.appVersion, bindingId: data.operationId };
      await tx.fcmToken.upsert({
        where: { token: data.token },
        create: { token: data.token, ...association },
        update: association,
      });
    } else {
      await tx.fcmToken.deleteMany({ where: { token: data.token, userId: principal.userId } });
    }
  });
}
