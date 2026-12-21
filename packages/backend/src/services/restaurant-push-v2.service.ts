import { z } from 'zod';
import { pushResourceHash, withPushRegistrationFence } from './push-registration-fence.service';
import { prisma } from '../config/database';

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
const webPushEndpoint = z.string().url().max(2048).refine(value => {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return value.startsWith('https://') && (
      host === 'fcm.googleapis.com' || host.endsWith('.fcm.googleapis.com') ||
      host === 'push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') ||
      host === 'web.push.apple.com' || host.endsWith('.push.apple.com') ||
      host === 'wns.windows.com'
    );
  } catch { return false; }
});
const webMutationSchema = z.discriminatedUnion('action', [
  z.object({
    endpoint: webPushEndpoint,
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/),
    operationId: z.string().uuid(),
    expectedRevision: revision,
    action: z.literal('register'),
  }).strict(),
  z.object({
    endpoint: webPushEndpoint,
    operationId: z.string().uuid(),
    expectedRevision: revision,
    action: z.literal('remove'),
  }).strict(),
]);

/**
 * Preparatory FCM path. It remains unmounted until the native client protocol
 * is complete. Authentication must supply a verified account-session principal.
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
      const association = { userId: principal.userId, sessionId: principal.sessionId, platform: data.platform,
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

/** Session-fenced Web Push registration. Authentication is supplied by the HTTP route. */
export async function mutateRestaurantWebPushV2(
  principal: { userId: string; sessionId: string; role: string },
  body: unknown,
) {
  const parsed = webMutationSchema.safeParse(body);
  if (!parsed.success) return { status: 'invalid' } as const;
  if (principal.role !== 'RESTAURANT' || !principal.userId ||
      !z.string().uuid().safeParse(principal.sessionId).success) return { status: 'unauthorized' } as const;
  const data = parsed.data;
  const payload = data.action === 'register'
    ? JSON.stringify([data.action, data.p256dh, data.auth])
    : JSON.stringify([data.action]);
  const result = await withPushRegistrationFence({
    kind: 'web', identifier: data.endpoint, userId: principal.userId,
    sessionId: principal.sessionId, operationId: data.operationId,
    expectedRevision: data.expectedRevision, payload, tombstone: data.action === 'remove',
    requiredRole: 'RESTAURANT',
  }, async tx => {
    if (data.action === 'register') {
      const association = { userId: principal.userId, sessionId: principal.sessionId, p256dh: data.p256dh, auth: data.auth,
        bindingId: data.operationId };
      await tx.pushSubscription.upsert({
        where: { endpoint: data.endpoint },
        create: { endpoint: data.endpoint, ...association },
        update: association,
      });
    } else {
      await tx.pushSubscription.deleteMany({
        where: { endpoint: data.endpoint, userId: principal.userId },
      });
    }
  });
  return { ...result, bindingId: data.operationId };
}

export async function readRestaurantWebPushRevision(endpoint: string): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ revision: bigint }>>`
    SELECT "revision" FROM "PushRegistrationFence"
    WHERE "resourceHash" = ${pushResourceHash('web', endpoint)}`;
  return rows[0]?.revision.toString() ?? '0';
}
