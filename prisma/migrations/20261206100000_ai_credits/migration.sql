-- Phase 14: AI credits (1 credit = $0.004 of real cost) replace the separate conversation + cost caps.
ALTER TABLE "UsageQuota" ADD COLUMN "aiCredits" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Conversation" ADD COLUMN "platformAiCostMicros" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Conversation" ADD COLUMN "platformAiCredits" INTEGER NOT NULL DEFAULT 0;

-- Existing usage (pre-launch): each counted conversation used at least 1 credit, and credits cover the cost.
UPDATE "UsageQuota" SET "aiCredits" = GREATEST("aiConversations", CEIL("aiCostMicros" / 4000.0)::int);
UPDATE "Conversation" SET "platformAiCredits" = 1 WHERE "platformAiPeriod" IS NOT NULL;
