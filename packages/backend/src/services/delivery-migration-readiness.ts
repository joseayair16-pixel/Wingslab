import type { PrismaClient } from '@prisma/client';

export const DRIVER_DELIVERY_MIGRATIONS = [
  '20261202000000_qr_delivery_claim',
  '20261205000000_delivery_confirmation_audit',
  '20261207000000_qr_claim_version',
] as const;

export const DRIVER_DELIVERY_COUNT_MIGRATIONS = [
  '20261205000000_delivery_confirmation_audit',
] as const;

export const DRIVER_DELIVERY_REASSIGN_MIGRATIONS = [
  ...DRIVER_DELIVERY_MIGRATIONS,
  '20261208000000_qr_claim_reassignment',
  '20261209000000_qr_reassignment_audit',
] as const;

export const DRIVER_DELIVERY_RELEASE_MIGRATIONS = [
  ...DRIVER_DELIVERY_REASSIGN_MIGRATIONS,
  '20261213000000_delivery_release_audit',
  '20261214000000_delivery_account_only_barrier',
] as const;

/**
 * Checks the Prisma ledger on every protected request. This is a readiness
 * check, not a schema or rollback guarantee; the interlocks remain the
 * authority for whether a feature may be enabled.
 */
export async function hasAppliedMigrations(
  db: PrismaClient,
  required: readonly string[],
): Promise<boolean> {
  if (required.length === 0) return false;

  const rows = await db.$queryRaw<Array<{ ok: boolean }>>`
    SELECT NOT EXISTS (
      SELECT 1
      FROM unnest(${[...required]}::text[]) AS required("name")
      WHERE NOT EXISTS (
        SELECT 1 FROM "_prisma_migrations" applied
        WHERE applied."migration_name" = required."name"
          AND applied."finished_at" IS NOT NULL
          AND applied."rolled_back_at" IS NULL
      )
    ) AS "ok"
  `;
  return rows.length === 1 && rows[0]?.ok === true;
}
