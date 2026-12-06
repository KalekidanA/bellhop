-- Phase 11: Business plan + founding members
ALTER TYPE "Plan" ADD VALUE 'BUSINESS' BEFORE 'AGENCY';

ALTER TABLE "Workspace" ADD COLUMN "founding" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "FoundingStatus" AS ENUM ('RESERVED', 'CONFIRMED');

CREATE TABLE "FoundingCounter" (
    "id" TEXT NOT NULL,
    "taken" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FoundingCounter_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FoundingSlot" (
    "id" TEXT NOT NULL,
    "pool" TEXT NOT NULL DEFAULT 'founding',
    "workspaceId" TEXT NOT NULL,
    "status" "FoundingStatus" NOT NULL DEFAULT 'RESERVED',
    "expiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FoundingSlot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FoundingSlot_pool_workspaceId_key" ON "FoundingSlot"("pool", "workspaceId");
CREATE INDEX "FoundingSlot_pool_status_expiresAt_idx" ON "FoundingSlot"("pool", "status", "expiresAt");

INSERT INTO "FoundingCounter" ("id", "taken") VALUES ('founding', 0) ON CONFLICT DO NOTHING;
