-- AlterTable
ALTER TABLE "AlertChannel" ADD COLUMN     "secret" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "offlineAlertedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "lastSeenAt" TIMESTAMP(3);
