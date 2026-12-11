import crypto from 'node:crypto';
import { prisma } from '../config/database';
import { hashToken } from '../utils/crypto';

const REFRESH_TOKEN_BYTES = 48;
const REFRESH_TOKEN_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

function generateToken(): string {
  return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

export async function createRefreshToken(userId: string): Promise<string> {
  const token = generateToken();
  await prisma.refreshToken.create({
    data: {
      token: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS),
    },
  });
  return token;
}

export async function validateAndRotateRefreshToken(
  currentToken: string,
): Promise<{ userId: string; refreshToken: string } | null> {
  // Lookup primario por hash. Si no existe, se intenta con el token en claro
  // (retrocompatibilidad con filas creadas antes de este cambio).
  let stored = await prisma.refreshToken.findUnique({
    where: { token: hashToken(currentToken) },
  });

  if (!stored) {
    const legacy = await prisma.refreshToken.findUnique({
      where: { token: currentToken },
    });
    if (legacy) {
      stored = legacy;
    }
  }

  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    return null;
  }

  const storedId = stored.id;
  const storedUserId = stored.userId;

  // Sin try/catch a propósito: si la transacción falla (caída de BD), el error
  // se propaga y la ruta responde 5xx para que el cliente lo trate como
  // transitorio. Devolver null aquí haría que respondiera 401 y el cliente
  // cerraría la sesión injustificadamente (la transacción revierte la
  // revocación, así que el token actual permanece válido para reintentarlo).
  const newToken = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.refreshToken.updateMany({
      where: { id: storedId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (claimed.count !== 1) return null;

    const next = generateToken();
    await tx.refreshToken.create({
      data: {
        token: hashToken(next),
        userId: storedUserId,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS),
      },
    });

    return next;
  });

  if (!newToken) return null;
  return { userId: storedUserId, refreshToken: newToken };
}

export async function revokeRefreshToken(token: string): Promise<void> {
  const tokenHash = hashToken(token);
  await prisma.refreshToken.updateMany({
    where: { token: tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await prisma.refreshToken.updateMany({
    where: { token, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserRefreshTokens(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function cleanupExpiredRefreshTokens(): Promise<number> {
  const result = await prisma.refreshToken.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  return result.count;
}
