-- AlterTable
ALTER TABLE "User" ADD COLUMN     "bannedIdFingerprint" TEXT;

-- CreateIndex
CREATE INDEX "User_bannedIdFingerprint_idx" ON "User"("bannedIdFingerprint");
