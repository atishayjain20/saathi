-- Swipe matching: a Request is now a match (ACCEPTED or CANCELLED). There is no production data, so requests that
-- never became matches are removed first; the enum rewrites below would fail on rows holding a removed value.
DELETE FROM "Request" WHERE "status" IN ('PENDING', 'DECLINED');
DELETE FROM "Notification" WHERE "type" IN ('REQUEST_RECEIVED', 'REQUEST_ACCEPTED');

-- CreateEnum
CREATE TYPE "SwipeAction" AS ENUM ('LIKE', 'PASS');

-- AlterEnum
BEGIN;
CREATE TYPE "NotificationType_new" AS ENUM ('MATCH', 'MESSAGE');
ALTER TABLE "Notification" ALTER COLUMN "type" TYPE "NotificationType_new" USING ("type"::text::"NotificationType_new");
ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
ALTER TYPE "NotificationType_new" RENAME TO "NotificationType";
DROP TYPE "public"."NotificationType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "RequestStatus_new" AS ENUM ('ACCEPTED', 'CANCELLED');
ALTER TABLE "public"."Request" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Request" ALTER COLUMN "status" TYPE "RequestStatus_new" USING ("status"::text::"RequestStatus_new");
ALTER TYPE "RequestStatus" RENAME TO "RequestStatus_old";
ALTER TYPE "RequestStatus_new" RENAME TO "RequestStatus";
DROP TYPE "public"."RequestStatus_old";
ALTER TABLE "Request" ALTER COLUMN "status" SET DEFAULT 'ACCEPTED';
COMMIT;

-- AlterTable
ALTER TABLE "Request" DROP COLUMN "message",
ALTER COLUMN "status" SET DEFAULT 'ACCEPTED';

-- CreateTable
CREATE TABLE "Swipe" (
    "tripId" TEXT NOT NULL,
    "targetTripId" TEXT NOT NULL,
    "action" "SwipeAction" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Swipe_pkey" PRIMARY KEY ("tripId","targetTripId")
);

-- CreateIndex
CREATE INDEX "Swipe_targetTripId_idx" ON "Swipe"("targetTripId");

-- AddForeignKey
ALTER TABLE "Swipe" ADD CONSTRAINT "Swipe_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Swipe" ADD CONSTRAINT "Swipe_targetTripId_fkey" FOREIGN KEY ("targetTripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

