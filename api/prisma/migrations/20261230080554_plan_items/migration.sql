-- CreateEnum
CREATE TYPE "PlanItemKind" AS ENUM ('CHECKLIST', 'ITINERARY');

-- CreateTable
CREATE TABLE "PlanItem" (
    "id" TEXT NOT NULL,
    "requestId" TEXT,
    "tripId" TEXT,
    "kind" "PlanItemKind" NOT NULL,
    "text" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "assigneeId" TEXT,
    "day" INTEGER,
    "time" TEXT,
    "note" TEXT,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlanItem_requestId_idx" ON "PlanItem"("requestId");

-- CreateIndex
CREATE INDEX "PlanItem_tripId_idx" ON "PlanItem"("tripId");

-- CreateIndex
CREATE INDEX "PlanItem_authorId_idx" ON "PlanItem"("authorId");

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one owner, and a day inside the fixed 30-day range (Prisma cannot express CHECKs).
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_one_owner" CHECK (("requestId" IS NULL) <> ("tripId" IS NULL));
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_day_range" CHECK ("day" IS NULL OR "day" BETWEEN 1 AND 30);
