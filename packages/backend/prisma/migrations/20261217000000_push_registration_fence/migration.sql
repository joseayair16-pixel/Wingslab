-- Preparatory only: this table is inert until the versioned protocol is wired.
-- Rows are retained as tombstones when an association is removed.
CREATE TABLE "PushRegistrationFence" (
  "resourceHash" TEXT PRIMARY KEY,
  "revision" BIGINT NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "operationId" TEXT,
  "sessionId" TEXT,
  "payloadHash" TEXT,
  "tombstone" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
