import { Prisma, PrismaClient } from '@prisma/client';

export type OperationalInterval = {
  startedAt: Date;
  endedAt: Date | null;
  status: string;
  isAcceptingOrders: boolean;
  isPaused: boolean;
};

export type OperationalWindow =
  | { covered: false; wasOpen: null }
  | { covered: true; wasOpen: boolean };

/** Half-open window [start, end). Gaps and unobserved history are unknown. */
export function evaluateOperationalWindow(
  intervals: OperationalInterval[], start: Date, end: Date, observedThrough: Date,
): OperationalWindow {
  const from = start.getTime();
  const until = end.getTime();
  const observed = observedThrough.getTime();
  if (![from, until, observed].every(Number.isFinite) || from >= until || until > observed) {
    return { covered: false, wasOpen: null };
  }
  let cursor = from;
  let wasOpen = false;
  for (const interval of intervals) {
    const left = interval.startedAt.getTime();
    const right = interval.endedAt?.getTime() ?? observed;
    if (!Number.isFinite(left) || !Number.isFinite(right) || right < left) {
      return { covered: false, wasOpen: null };
    }
    if (right <= from || left >= until || right === left) continue;
    if (left > cursor) return { covered: false, wasOpen: null };
    if (right > cursor) {
      if (interval.status === 'ACTIVE' && interval.isAcceptingOrders && !interval.isPaused) wasOpen = true;
      cursor = right;
    }
    if (cursor >= until) return { covered: true, wasOpen };
  }
  return { covered: false, wasOpen: null };
}

/**
 * Locks the restaurant before reading, serializing against trigger-backed
 * writes. Callers making a decision must use this inside their transaction and
 * keep the lock until that decision is committed.
 */
export async function readOperationalWindow(
  tx: Prisma.TransactionClient, restaurantId: string, start: Date, end: Date,
): Promise<OperationalWindow> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Restaurant" WHERE "id" = ${restaurantId} FOR UPDATE
  `;
  if (!locked.length) return { covered: false, wasOpen: null };
  const [clock] = await tx.$queryRaw<{ observedThrough: Date }[]>`
    SELECT clock_timestamp() AT TIME ZONE 'UTC' AS "observedThrough"
  `;
  const intervals = await tx.$queryRaw<OperationalInterval[]>`
    SELECT "startedAt", "endedAt", "status", "isAcceptingOrders", "isPaused"
    FROM "RestaurantOperationalInterval"
    WHERE "restaurantId" = ${restaurantId}
      AND "startedAt" < ${end}
      AND ("endedAt" IS NULL OR "endedAt" > ${start})
    ORDER BY "startedAt", "id"
  `;
  return evaluateOperationalWindow(intervals, start, end, clock.observedThrough);
}

/** Convenience for observation only; decisions should use readOperationalWindow. */
export function getOperationalWindow(
  prisma: PrismaClient, restaurantId: string, start: Date, end: Date,
): Promise<OperationalWindow> {
  return prisma.$transaction(tx => readOperationalWindow(tx, restaurantId, start, end));
}
