import { PrismaClient } from '@prisma/client';
import {
  DRIVER_DELIVERY_MIGRATIONS,
  DRIVER_DELIVERY_COUNT_MIGRATIONS,
  DRIVER_DELIVERY_REASSIGN_MIGRATIONS,
  hasAppliedMigrations,
} from './delivery-migration-readiness';

describe('delivery migration readiness', () => {
  it('uses explicit minimal migration sets per feature', () => {
    expect(DRIVER_DELIVERY_MIGRATIONS).toEqual([
      '20261202000000_qr_delivery_claim',
      '20261205000000_delivery_confirmation_audit',
      '20261207000000_qr_claim_version',
    ]);
    expect(DRIVER_DELIVERY_COUNT_MIGRATIONS).toEqual([
      '20261205000000_delivery_confirmation_audit',
    ]);
    expect(DRIVER_DELIVERY_REASSIGN_MIGRATIONS).toEqual([
      ...DRIVER_DELIVERY_MIGRATIONS, '20261208000000_qr_claim_reassignment',
      '20261209000000_qr_reassignment_audit',
    ]);
  });

  it('fails closed for an empty set, incomplete ledger, or malformed result', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ ok: true }])
      .mockResolvedValueOnce([{ ok: false }])
      .mockResolvedValueOnce([]);
    const db = { $queryRaw: queryRaw as unknown as PrismaClient['$queryRaw'] } as PrismaClient;

    await expect(hasAppliedMigrations(db, [])).resolves.toBe(false);
    expect(queryRaw).not.toHaveBeenCalled();
    await expect(hasAppliedMigrations(db, DRIVER_DELIVERY_MIGRATIONS)).resolves.toBe(true);
    await expect(hasAppliedMigrations(db, DRIVER_DELIVERY_MIGRATIONS)).resolves.toBe(false);
    await expect(hasAppliedMigrations(db, DRIVER_DELIVERY_MIGRATIONS)).resolves.toBe(false);
  });

  it('checks each required ledger entry is finished and not rolled back', async () => {
    let sql = '';
    let values: unknown[] = [];
    const queryRaw = jest.fn((strings: TemplateStringsArray, ...interpolations: unknown[]) => {
      sql = strings.join('?');
      values = interpolations;
      return Promise.resolve([{ ok: true }]);
    });
    const db = { $queryRaw: queryRaw as unknown as PrismaClient['$queryRaw'] } as PrismaClient;

    await expect(hasAppliedMigrations(db, DRIVER_DELIVERY_MIGRATIONS)).resolves.toBe(true);
    expect(sql).toContain('unnest(?::text[])');
    expect(sql).toContain('"finished_at" IS NOT NULL');
    expect(sql).toContain('"rolled_back_at" IS NULL');
    expect(values).toEqual([DRIVER_DELIVERY_MIGRATIONS]);
  });
});
