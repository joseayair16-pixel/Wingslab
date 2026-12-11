import bcryptjs from 'bcryptjs';
import { prisma } from '../config/database';

export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, password: true },
  });
  if (!account) return 'not-found' as const;

  const matches = /^\$2[aby]\$\d{2}\$/.test(account.password)
    ? await bcryptjs.compare(currentPassword, account.password)
    : account.password === currentPassword;
  if (!matches) return 'invalid' as const;

  const password = await bcryptjs.hash(newPassword, 10);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${account.id} FOR UPDATE`;
    const updated = await tx.user.updateMany({
      where: { id: account.id, password: account.password },
      data: { password },
    });
    if (updated.count !== 1) return 'invalid' as const;
    await tx.$executeRaw`UPDATE "AccountSession" SET "revokedAt" = clock_timestamp()
      WHERE "userId" = ${account.id} AND "revokedAt" IS NULL`;
    await tx.refreshToken.updateMany({
      where: { userId: account.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return 'updated' as const;
  }, { isolationLevel: 'ReadCommitted' });
}
