-- CreateEnum
CREATE TYPE "LocationAudience" AS ENUM ('MATCH', 'GROUP', 'LINK');

-- CreateTable
CREATE TABLE "LocationShare" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "audience" "LocationAudience" NOT NULL,
    "requestId" TEXT,
    "tripId" TEXT,
    "linkTokenHash" TEXT,
    "deviceKeyHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "accuracyM" DOUBLE PRECISION,
    "pointAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LocationShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LocationShare_linkTokenHash_key" ON "LocationShare"("linkTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "LocationShare_deviceKeyHash_key" ON "LocationShare"("deviceKeyHash");

-- CreateIndex
CREATE INDEX "LocationShare_ownerId_idx" ON "LocationShare"("ownerId");

-- CreateIndex
CREATE INDEX "LocationShare_requestId_idx" ON "LocationShare"("requestId");

-- CreateIndex
CREATE INDEX "LocationShare_tripId_idx" ON "LocationShare"("tripId");

-- CreateIndex
CREATE INDEX "LocationShare_expiresAt_idx" ON "LocationShare"("expiresAt");

-- AddForeignKey
ALTER TABLE "LocationShare" ADD CONSTRAINT "LocationShare_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationShare" ADD CONSTRAINT "LocationShare_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LocationShare" ADD CONSTRAINT "LocationShare_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
