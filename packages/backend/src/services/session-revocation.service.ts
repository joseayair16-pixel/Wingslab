import { prisma } from '../config/database';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Revoca TODAS las sesiones del usuario en una sola transacción. */
export async function revokeAllSessionsForUser(userId: string, tx: Tx = prisma): Promise<void> {
  await tx.$executeRaw`UPDATE "AccountSession" SET "revokedAt" = clock_timestamp()
    WHERE "userId" = ${userId} AND "revokedAt" IS NULL`;
  await tx.$executeRaw`UPDATE "WingslabDriverSession" SET "revokedAt" = clock_timestamp()
    WHERE "userId" = ${userId} AND "revokedAt" IS NULL`;
  await tx.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  // Revocar todas las sesiones invalida también todas las suscripciones push
  // del usuario; al volver a iniciar sesión cada dispositivo se registra de nuevo.
  await tx.$executeRaw`DELETE FROM "PushSubscription" WHERE "userId" = ${userId}`;
  await tx.$executeRaw`DELETE FROM "FcmToken" WHERE "userId" = ${userId}`;
}
