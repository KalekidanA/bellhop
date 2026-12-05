-- Phase 15: beginner wins (try-it demo, unanswered questions, industry starters, weekly summary)
ALTER TYPE "UsageKind" ADD VALUE 'DEMO_AI';

ALTER TABLE "Membership" ADD COLUMN "weeklySummary" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Workspace" ADD COLUMN "lastWeeklyAt" TEXT;
ALTER TABLE "Widget" ADD COLUMN "quickQuestions" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "starter" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "unansweredQuestion" TEXT,
  ADD COLUMN "unansweredAt" TIMESTAMP(3),
  ADD COLUMN "unansweredResolvedAt" TIMESTAMP(3);
CREATE INDEX "Conversation_workspaceId_unansweredAt_idx" ON "Conversation"("workspaceId", "unansweredAt");

CREATE TABLE "DemoSession" (
    "id" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "questions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DemoSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DemoSession_ipHash_day_key" ON "DemoSession"("ipHash", "day");

CREATE TABLE "DemoBudget" (
    "day" TEXT NOT NULL,
    "costMicros" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "DemoBudget_pkey" PRIMARY KEY ("day")
);
