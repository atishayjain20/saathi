-- AlterTable
ALTER TABLE "User" ADD COLUMN     "banReason" TEXT;

-- Users who submitted an ID before idSubmittedAt existed: use their last update as the best available time.
UPDATE "User" SET "idSubmittedAt" = "updatedAt" WHERE "verificationStatus" <> 'NONE' AND "idSubmittedAt" IS NULL;
