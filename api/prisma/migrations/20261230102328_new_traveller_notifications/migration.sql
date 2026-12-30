-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'NEW_TRAVELLER';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "targetTripId" TEXT,
ADD COLUMN     "tripId" TEXT,
ALTER COLUMN "requestId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notifyNewTravellers" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "Notification_tripId_createdAt_idx" ON "Notification"("tripId", "createdAt");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_targetTripId_fkey" FOREIGN KEY ("targetTripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
