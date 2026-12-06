-- Phase 10: Agency plan
ALTER TYPE "Plan" ADD VALUE 'AGENCY';

CREATE TYPE "ConversationChannel" AS ENUM ('WIDGET', 'EMAIL');
CREATE TYPE "UsageKind" AS ENUM ('AI_CALL', 'AI_TOPUP', 'SMS', 'SMS_TOPUP');

ALTER TABLE "User"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "pendingPhone" TEXT,
  ADD COLUMN "phoneCodeHash" TEXT,
  ADD COLUMN "phoneCodeExpiresAt" TIMESTAMP(3),
  ADD COLUMN "phoneCodeAttempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Workspace"
  ADD COLUMN "agencyId" TEXT,
  ADD COLUMN "agencyExtraClients" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "agencyExtraItemId" TEXT,
  ADD COLUMN "brandName" TEXT,
  ADD COLUMN "brandLogoUrl" TEXT,
  ADD COLUMN "brandColor" TEXT,
  ADD COLUMN "inboundToken" TEXT,
  ADD COLUMN "lastReportPeriod" TEXT;
CREATE UNIQUE INDEX "Workspace_inboundToken_key" ON "Workspace"("inboundToken");
CREATE INDEX "Workspace_agencyId_idx" ON "Workspace"("agencyId");
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Membership"
  ADD COLUMN "allClients" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "smsAlerts" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Conversation"
  ADD COLUMN "channel" "ConversationChannel" NOT NULL DEFAULT 'WIDGET',
  ADD COLUMN "emailSubject" TEXT,
  ADD COLUMN "emailMessageId" TEXT,
  ADD COLUMN "platformAiPeriod" TEXT;

ALTER TABLE "Message" ADD COLUMN "platformAi" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "UsageQuota" (
    "agencyId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "aiConversations" INTEGER NOT NULL DEFAULT 0,
    "aiCostMicros" INTEGER NOT NULL DEFAULT 0,
    "aiTopups" INTEGER NOT NULL DEFAULT 0,
    "smsUsed" INTEGER NOT NULL DEFAULT 0,
    "smsTopups" INTEGER NOT NULL DEFAULT 0,
    "aiAlert80At" TIMESTAMP(3),
    "aiAlert100At" TIMESTAMP(3),
    "smsAlert100At" TIMESTAMP(3),
    CONSTRAINT "UsageQuota_pkey" PRIMARY KEY ("agencyId","period")
);
ALTER TABLE "UsageQuota" ADD CONSTRAINT "UsageQuota_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "UsageLedger" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "period" TEXT NOT NULL,
    "kind" "UsageKind" NOT NULL,
    "units" INTEGER NOT NULL DEFAULT 0,
    "costMicros" INTEGER NOT NULL DEFAULT 0,
    "refId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsageLedger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UsageLedger_kind_refId_key" ON "UsageLedger"("kind", "refId");
CREATE INDEX "UsageLedger_agencyId_period_idx" ON "UsageLedger"("agencyId", "period");

CREATE TABLE "CustomHostname" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "cloudflareId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sslStatus" TEXT,
    "ownershipName" TEXT,
    "ownershipValue" TEXT,
    "sslTxtName" TEXT,
    "sslTxtValue" TEXT,
    "lastError" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomHostname_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CustomHostname_hostname_key" ON "CustomHostname"("hostname");
CREATE INDEX "CustomHostname_agencyId_idx" ON "CustomHostname"("agencyId");
ALTER TABLE "CustomHostname" ADD CONSTRAINT "CustomHostname_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SendingDomain" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "resendId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'not_started',
    "records" JSONB,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SendingDomain_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SendingDomain_workspaceId_key" ON "SendingDomain"("workspaceId");
CREATE UNIQUE INDEX "SendingDomain_domain_key" ON "SendingDomain"("domain");
ALTER TABLE "SendingDomain" ADD CONSTRAINT "SendingDomain_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hard caps backstop: counters can never go negative or past a sane ceiling.
ALTER TABLE "UsageQuota" ADD CONSTRAINT "UsageQuota_nonneg" CHECK ("aiConversations" >= 0 AND "aiCostMicros" >= 0 AND "smsUsed" >= 0 AND "aiTopups" >= 0 AND "smsTopups" >= 0);
