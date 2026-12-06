-- Phase 19: two-step login (TOTP), backup codes, step-up.
ALTER TABLE "User" ADD COLUMN "totpSecret" TEXT,
  ADD COLUMN "totpPendingSecret" TEXT,
  ADD COLUMN "totpEnabledAt" TIMESTAMP(3),
  ADD COLUMN "totpLastStep" INTEGER,
  ADD COLUMN "twoFactorDueAt" TIMESTAMP(3);

ALTER TABLE "Session" ADD COLUMN "twoFactorPending" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stepUpAt" TIMESTAMP(3);

CREATE TABLE "BackupCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BackupCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BackupCode_codeHash_key" ON "BackupCode"("codeHash");
CREATE INDEX "BackupCode_userId_idx" ON "BackupCode"("userId");
ALTER TABLE "BackupCode" ADD CONSTRAINT "BackupCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
