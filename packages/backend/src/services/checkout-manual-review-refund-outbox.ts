import type { PrismaClient } from '@prisma/client';
import { fetchMercadoPagoOrder, refundAccreditedMercadoPagoOrder } from './mercado-pago-orders';

const BATCH_SIZE = 20;
const LEASE_MS = 30_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;

/**
 * Reconcile durable refunds for manual-review payments. There is no order row:
 * the provider order is identified by the persisted providerOrderId and matched
 * against the intent reference. The same stable idempotency key is reused on
 * every retry, so a lost response never produces a second charge refund.
 */
export async function processManualReviewRefundOutbox(
  db: PrismaClient,
  accessToken: string | undefined,
  onError: (error: unknown, intentId: string) => void,
  now = new Date(),
  limit = BATCH_SIZE,
) {
  if (!accessToken) return 0;
  const due = await db.manualReviewRefund.findMany({
    where: {
      OR: [
        { state: 'PENDING', nextAttemptAt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
        { state: 'PROCESSING', leaseUntil: { lte: now } },
      ],
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    take: Math.min(Math.max(limit, 1), BATCH_SIZE),
    select: { id: true, intentId: true },
  });

  let refunded = 0;
  for (const candidate of due) {
    // A per-claim deadline also acts as a fencing token: a stale worker may
    // not release or complete work after another worker has reclaimed it.
    const claimUntil = new Date(Math.max(Date.now(), now.getTime()) + LEASE_MS);
    const claimed = await db.manualReviewRefund.updateMany({
      where: {
        id: candidate.id,
        OR: [
          { state: 'PENDING', nextAttemptAt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
          { state: 'PROCESSING', leaseUntil: { lte: now } },
        ],
      },
      data: { state: 'PROCESSING', leaseUntil: claimUntil, attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;

    try {
      const request = await db.manualReviewRefund.findUniqueOrThrow({ where: { id: candidate.id } });
      const order = await fetchMercadoPagoOrder(accessToken, request.providerOrderId);
      if (order.external_reference !== request.intentId) {
        throw new Error('La orden del proveedor no coincide con el intento local.');
      }

      // A lost refund response is reconciled by reading the order before retrying.
      if (order.status === 'refunded' || (order.status === 'processed' && order.status_detail === 'refunded')) {
        const completed = await markManualReviewRefunded(db, request.intentId, request.id, claimUntil);
        if (!completed) continue;
        refunded += 1;
        continue;
      }

      await refundAccreditedMercadoPagoOrder(accessToken, order, request.idempotencyKey);
      const completed = await markManualReviewRefunded(db, request.intentId, request.id, claimUntil);
      if (!completed) continue;
      refunded += 1;
    } catch (error) {
      onError(error, candidate.intentId);
      const current = await db.manualReviewRefund.findUnique({
        where: { id: candidate.id },
        select: { attempts: true },
      });
      const attempts = current?.attempts ?? 1;
      const backoff = Math.min(15_000 * (2 ** Math.min(attempts - 1, 10)), MAX_BACKOFF_MS);
      await db.manualReviewRefund.updateMany({
        where: { id: candidate.id, state: 'PROCESSING', leaseUntil: claimUntil },
        data: {
          state: 'PENDING', leaseUntil: null,
          nextAttemptAt: new Date(Math.max(Date.now(), now.getTime()) + backoff),
          lastError: 'El reembolso no pudo confirmarse; se reintentará.',
        },
      }).catch(retryError => {
        onError(retryError, candidate.intentId);
        return;
      });
    }
  }
  return refunded;
}

async function markManualReviewRefunded(db: PrismaClient, intentId: string, requestId: string, claimUntil: Date) {
  return db.$transaction(async tx => {
    const completed = await tx.manualReviewRefund.updateMany({
      where: { id: requestId, state: 'PROCESSING', leaseUntil: claimUntil },
      data: { state: 'REFUNDED', refundedAt: new Date(), leaseUntil: null, lastError: null },
    });
    if (!completed.count) return false;
    // The intent is terminal too; never recreate an order from a refunded payment.
    await tx.checkoutPaymentIntent.updateMany({
      where: { id: intentId, reviewDecision: 'REFUND' },
      data: { state: 'REFUNDED' },
    });
    return true;
  });
}
