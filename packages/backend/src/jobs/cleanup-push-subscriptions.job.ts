import cron from 'node-cron';
import { prisma } from '../config/database';
import { probePushSubscription } from '../services/notification.service';
import { probeFcmToken, isFcmConfigured } from '../services/fcm.service';
import { logger } from '../utils/logger';

// Umbral de antigüedad: solo probamos endpoints que no se han re-sincronizado
// recientemente. Una app activa re-sincroniza su suscripción al cargar
// (updatedAt se actualiza), así que los endpoints "dormidos" son los que
// probablemente murieron (dispositivo abandonado, navegador limpiado, iOS rota).
const STALE_DAYS = 30;
const BATCH_SIZE = 25;

const ACTIVE_PUSH_SESSION_SQL = `
  (s."revokedAt" IS NULL
    AND COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
    AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP)`;

/**
 * Elimina registros push cuya sesión fue revocada, expiró o ya no existe.
 * Es la limpieza estructural que complementa la baja inmediata en logout y el
 * filtro de envío: ningún endpoint de una sesión cerrada debe quedar vivo.
 */
export async function cleanupOrphanedSessionRegistrations(): Promise<{ web: number; fcm: number }> {
  const web = await prisma.$executeRawUnsafe(`
    DELETE FROM "PushSubscription" AS ps
    WHERE ps."sessionId" IS NULL
       OR NOT (
         EXISTS (
           SELECT 1 FROM "AccountSession" AS s
           WHERE s."id" = ps."sessionId" AND s."userId" = ps."userId"
             AND ${ACTIVE_PUSH_SESSION_SQL}
         )
         OR EXISTS (
           SELECT 1 FROM "WingslabDriverSession" AS s
           WHERE s."id" = ps."sessionId" AND s."userId" = ps."userId"
             AND ${ACTIVE_PUSH_SESSION_SQL}
         )
       )
  `);
  const fcm = await prisma.$executeRawUnsafe(`
    DELETE FROM "FcmToken" AS ft
    WHERE ft."sessionId" IS NULL
       OR NOT (
         EXISTS (
           SELECT 1 FROM "AccountSession" AS s
           WHERE s."id" = ft."sessionId" AND s."userId" = ft."userId"
             AND ${ACTIVE_PUSH_SESSION_SQL}
         )
         OR EXISTS (
           SELECT 1 FROM "WingslabDriverSession" AS s
           WHERE s."id" = ft."sessionId" AND s."userId" = ft."userId"
             AND ${ACTIVE_PUSH_SESSION_SQL}
         )
       )
  `);
  return { web: Number(web) || 0, fcm: Number(fcm) || 0 };
}

/**
 * Barre suscripciones push obsoletas y elimina las que ya no están activas
 * (el navegador responde 410/404). Complementa la limpieza "lazy" que ocurre
 * en cada envío: aquí se limpian endpoints muertos aunque no se haya enviado
 * push a ese usuario recientemente.
 */
async function cleanupStalePushSubscriptions() {
  const cutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000);

  const stale = await prisma.pushSubscription.findMany({
    where: { updatedAt: { lte: cutoff } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });

  if (stale.length === 0) return 0;

  const deadIds: string[] = [];
  for (let i = 0; i < stale.length; i += BATCH_SIZE) {
    const batch = stale.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (sub) => {
        try {
          const alive = await probePushSubscription(sub);
          return alive ? null : sub.id;
        } catch {
          return null; // error no concluyente: no borrar
        }
      })
    );
    for (const id of results) {
      if (id) deadIds.push(id);
    }
  }

  if (deadIds.length === 0) return 0;

  const deleted = await prisma.pushSubscription.deleteMany({
    where: { id: { in: deadIds } },
  });
  return deleted.count;
}

/**
 * Elimina tokens FCM de dispositivos abandonados (mayores a STALE_DAYS sin
 * re-sincronizarse). Un token re-sincronizado en cada arranque de la app
 * nativa actualiza su updatedAt; los que no lo hacen probablemente murieron.
 */
async function cleanupStaleFcmTokens(): Promise<number> {
  if (!isFcmConfigured()) return 0;

  const cutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000);
  const stale = await prisma.fcmToken.findMany({
    where: { updatedAt: { lte: cutoff } },
    select: { id: true, token: true },
  });

  if (stale.length === 0) return 0;

  const deadIds: string[] = [];
  for (let i = 0; i < stale.length; i += BATCH_SIZE) {
    const batch = stale.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (t) => {
        try {
          const alive = await probeFcmToken(t.token);
          return alive ? null : t.id;
        } catch {
          return null; // error no concluyente: no borrar
        }
      })
    );
    for (const id of results) {
      if (id) deadIds.push(id);
    }
  }

  if (deadIds.length === 0) return 0;

  const deleted = await prisma.fcmToken.deleteMany({
    where: { id: { in: deadIds } },
  });
  return deleted.count;
}

export function startCleanupPushSubscriptionsJob() {
  cron.schedule('0 4 * * 1', async () => {
    try {
      const orphaned = await cleanupOrphanedSessionRegistrations();
      if (orphaned.web > 0 || orphaned.fcm > 0) {
        logger.info(`[CleanupPush] ${orphaned.web} suscripciones web y ${orphaned.fcm} tokens FCM de sesiones cerradas eliminados.`);
      }
    } catch (err) {
      logger.error('[CleanupPush] Error limpiando registros de sesiones cerradas:', err);
    }

    try {
      const deleted = await cleanupStalePushSubscriptions();
      if (deleted > 0) {
        logger.info(`[CleanupPush] ${deleted} suscripciones push obsoletas eliminadas.`);
      }
    } catch (err) {
      logger.error('[CleanupPush] Error en limpieza de suscripciones push:', err);
    }

    try {
      const deletedFcm = await cleanupStaleFcmTokens();
      if (deletedFcm > 0) {
        logger.info(`[CleanupPush] ${deletedFcm} tokens FCM obsoletos eliminados.`);
      }
    } catch (err) {
      logger.error('[CleanupPush] Error en limpieza de tokens FCM:', err);
    }
  });
}
