import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('claim version migration contract', () => {
  const sql = readFileSync(join(__dirname, '../../prisma/migrations/20261207000000_qr_claim_version/migration.sql'), 'utf8');
  it('backfills existing rows with a per-row UUID default, enforces uniqueness and freezes identity', () => {
    expect(sql).toMatch(/ADD COLUMN "claimVersion" UUID NOT NULL DEFAULT gen_random_uuid\(\)/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX "QrDeliveryClaim_claimVersion_key"/);
    expect(sql).toContain('BEFORE INSERT ON "QrDeliveryClaim"');
    expect(sql).toContain('NEW."claimVersion" := gen_random_uuid()');
    expect(sql).toContain('BEFORE UPDATE OF "claimVersion", "orderId", "driverId"');
    for (const field of ['claimVersion', 'orderId', 'driverId']) {
      expect(sql).toContain(`NEW."${field}" IS DISTINCT FROM OLD."${field}"`);
    }
    expect(sql).not.toMatch(/\b(?:DELETE|DROP|TRUNCATE)\b/i);
  });
});
