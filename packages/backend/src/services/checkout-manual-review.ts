import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../errors/app-error';

export const manualReviewDecisionSchema = z.enum(['refund', 'mark_resolved']);
export type ManualReviewDecision = z.infer<typeof manualReviewDecisionSchema>;

const decisionCode: Record<ManualReviewDecision, string> = {
  refund: 'REFUND',
  mark_resolved: 'MARK_RESOLVED',
};
const decisionState: Record<ManualReviewDecision, string> = {
  refund: 'REFUND_PENDING',
  mark_resolved: 'RESOLVED',
};

export type ManualReviewResolution =
  | { status: 'resolved' | 'already_resolved'; intentId: string; decision: ManualReviewDecision; outboxId: string | null }
  | { status: 'not_found' }
  | { status: 'refund_unavailable'; intentId: string }
  | { status: 'conflict'; intentId: string; currentDecision: string | null };

/**
 * Stable provider idempotency key: derived only from the intent UUID, so every
 * retry of the same refund reuses the exact same key even after a process restart.
 */
export function manualReviewRefundIdempotencyKey(intentId: string): string {
  const digest = createHash('sha256').update(`wingslab:manual-review-refund:${intentId}`).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // UUID v5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Minimal, restaurant-scoped view of accredited payments awaiting a decision. */
export type ManualReviewPaymentView = {
  intentId: string;
  amountCents: number;
  declineReason: string | null;
  createdAt: Date;
};

type ManualReviewRow = {
  id: string;
  amountCents: number;
  declineReason: string | null;
  createdAt: Date;
};

const manualReviewSelect = {
  id: true, amountCents: true, declineReason: true, createdAt: true,
} as const;

// Clave estable de ordenación: (createdAt, id) decreciente. Las entradas nuevas
// quedan antes del cursor actual y no desplazan las páginas que ya se recorren.
const manualReviewOrderBy: Prisma.CheckoutPaymentIntentOrderByWithRelationInput[] = [
  { createdAt: 'desc' }, { id: 'desc' },
];

function manualReviewWhere(restaurantId: string): Prisma.CheckoutPaymentIntentWhereInput {
  return { restaurantId, state: 'MANUAL_REVIEW', reviewDecision: null };
}

function toView(intent: ManualReviewRow): ManualReviewPaymentView {
  return {
    intentId: intent.id,
    amountCents: intent.amountCents,
    declineReason: intent.declineReason,
    createdAt: intent.createdAt,
  };
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? 100, 1), 100);
}

/** Forma legacy: devuelve directamente el array (sin envolver en `items`). */
export async function listManualReviewPayments(
  db: PrismaClient, restaurantId: string, limit = 100,
): Promise<ManualReviewPaymentView[]> {
  const rows = await db.checkoutPaymentIntent.findMany({
    where: manualReviewWhere(restaurantId),
    orderBy: manualReviewOrderBy,
    take: clampLimit(limit),
    select: manualReviewSelect,
  });
  return rows.map(toView);
}

/** Cursor opaco: codifica la clave (createdAt, id) de la última fila devuelta. */
export type ManualReviewCursor = { createdAt: string; id: string };

export function encodeManualReviewCursor(cursor: ManualReviewCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** Un cursor malformado se rechaza: nunca se convierte en un filtro inventado. */
export function decodeManualReviewCursor(raw: string): ManualReviewCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const createdAt = typeof record.createdAt === 'string' ? record.createdAt : null;
    const id = typeof record.id === 'string' ? record.id : null;
    if (!createdAt || !id || !Number.isFinite(Date.parse(createdAt))) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export type ListManualReviewPageOptions = {
  limit?: number;
  cursor?: string;
  offset?: number;
};

export type ManualReviewPageResult =
  | { status: 'ok'; items: ManualReviewPaymentView[]; nextCursor: string | null; total: number | null }
  | { status: 'invalid_cursor' };

function timestampOf(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Paginación para la bandeja. Con `cursor` usa keyset sobre (createdAt, id) y
 * solo devuelve `nextCursor`; con `offset` usa skip/take y devuelve `total`.
 * El llamador decide qué envelope usar; esta función jamás toca cobros.
 */
export async function listManualReviewPaymentsPage(
  db: PrismaClient, restaurantId: string, options: ListManualReviewPageOptions = {},
): Promise<ManualReviewPageResult> {
  const limit = clampLimit(options.limit);
  const where = manualReviewWhere(restaurantId);

  if (options.cursor !== undefined || options.offset === undefined) {
    if (options.cursor !== undefined) {
      const decoded = decodeManualReviewCursor(options.cursor);
      if (!decoded) return { status: 'invalid_cursor' };
      const boundary = new Date(decoded.createdAt);
      where.OR = [
        { createdAt: { lt: boundary } },
        { createdAt: boundary, id: { lt: decoded.id } },
      ];
    }
    const rows = await db.checkoutPaymentIntent.findMany({
      where, orderBy: manualReviewOrderBy, take: limit + 1, select: manualReviewSelect,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const nextCursor = hasMore && last
      ? encodeManualReviewCursor({ createdAt: timestampOf(last.createdAt), id: last.id })
      : null;
    return { status: 'ok', items: page.map(toView), nextCursor, total: null };
  }

  const offset = options.offset ?? 0;
  const [rows, total] = await Promise.all([
    db.checkoutPaymentIntent.findMany({
      where, orderBy: manualReviewOrderBy, skip: offset, take: limit, select: manualReviewSelect,
    }),
    db.checkoutPaymentIntent.count({ where }),
  ]);
  return { status: 'ok', items: rows.map(toView), nextCursor: null, total };
}

type ResolveInput = {
  intentId: string;
  restaurantId: string;
  decision: ManualReviewDecision;
  actorUserId: string;
  note?: string | null;
  ipAddress?: string | null;
};

/**
 * Resolve one manual-review payment exactly once. Repeating the same decision
 * is a no-op (no second audit row, no second refund request); a different
 * decision is a conflict. All writes, including the outbox, share one transaction.
 */
export async function resolveManualReviewPayment(db: PrismaClient, input: ResolveInput): Promise<ManualReviewResolution> {
  const decision = manualReviewDecisionSchema.parse(input.decision);
  const note = input.note?.trim().slice(0, 500) || null;

  return db.$transaction(async tx => {
    const intent = await tx.checkoutPaymentIntent.findUnique({
      where: { id: input.intentId },
      select: { restaurantId: true, state: true, reviewDecision: true, providerOrderId: true },
    });
    if (!intent || intent.restaurantId !== input.restaurantId) return { status: 'not_found' as const };

    const currentDecision = intent.reviewDecision;
    if (intent.state !== 'MANUAL_REVIEW' || currentDecision !== null) {
      return alreadyResolvedOrConflict(tx, input.intentId, decision, currentDecision);
    }
    if (decision === 'refund' && !intent.providerOrderId) {
      return { status: 'refund_unavailable' as const, intentId: input.intentId };
    }

    const reviewedAt = new Date();
    const claimed = await tx.checkoutPaymentIntent.updateMany({
      where: {
        id: input.intentId,
        restaurantId: input.restaurantId,
        state: 'MANUAL_REVIEW',
        reviewDecision: null,
      },
      data: {
        state: decisionState[decision],
        reviewDecision: decisionCode[decision],
        reviewedAt,
        reviewedBy: input.actorUserId,
        reviewNote: note,
      },
    });
    if (!claimed.count) {
      // A concurrent worker won the claim; replay the same decision idempotently.
      const current = await tx.checkoutPaymentIntent.findUnique({
        where: { id: input.intentId },
        select: { reviewDecision: true },
      });
      return alreadyResolvedOrConflict(tx, input.intentId, decision, current?.reviewDecision ?? null);
    }

    let outboxId: string | null = null;
    if (decision === 'refund') {
      outboxId = randomUUID();
      const idempotencyKey = manualReviewRefundIdempotencyKey(input.intentId);
      const inserted = await tx.manualReviewRefund.createMany({
        data: {
          id: outboxId,
          intentId: input.intentId,
          restaurantId: input.restaurantId,
          providerOrderId: intent.providerOrderId as string,
          idempotencyKey,
        },
        skipDuplicates: true,
      });
      if (!inserted.count) {
        const existing = await tx.manualReviewRefund.findUnique({
          where: { intentId: input.intentId },
          select: { id: true, idempotencyKey: true },
        });
        if (!existing || existing.idempotencyKey !== idempotencyKey) {
          // Roll back the state transition: a different refund key would risk a double charge.
          throw new AppError(409, 'MANUAL_REFUND_KEY_CONFLICT', 'La clave de reembolso existente no coincide con el pago.');
        }
        outboxId = existing.id;
      }
    }

    await tx.auditLog.create({
      data: {
        userId: input.actorUserId,
        action: decision === 'refund' ? 'MANUAL_REVIEW_REFUND_REQUESTED' : 'MANUAL_REVIEW_RESOLVED',
        entity: 'CheckoutPaymentIntent',
        entityId: input.intentId,
        oldValue: JSON.stringify({ state: 'MANUAL_REVIEW', reviewDecision: null }),
        newValue: JSON.stringify({
          state: decisionState[decision], reviewDecision: decisionCode[decision],
          reviewedBy: input.actorUserId, reviewedAt: reviewedAt.toISOString(), note, outboxId,
        }),
        ipAddress: input.ipAddress ?? null,
      },
    });

    return { status: 'resolved' as const, intentId: input.intentId, decision, outboxId };
  });
}

type ReadOnlyTx = {
  manualReviewRefund: {
    findUnique: (args: { where: { intentId: string }; select: { id: true } }) => Promise<{ id: string } | null>;
  };
};

async function alreadyResolvedOrConflict(
  tx: ReadOnlyTx,
  intentId: string,
  decision: ManualReviewDecision,
  currentDecision: string | null,
): Promise<ManualReviewResolution> {
  if (currentDecision !== decisionCode[decision]) {
    return { status: 'conflict', intentId, currentDecision };
  }
  const outbox = await tx.manualReviewRefund.findUnique({ where: { intentId }, select: { id: true } });
  return {
    status: 'already_resolved', intentId, decision, outboxId: outbox?.id ?? null,
  };
}
