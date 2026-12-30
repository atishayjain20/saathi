-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "albumPhotoId" TEXT;

-- CreateTable
CREATE TABLE "AlbumPhoto" (
    "id" TEXT NOT NULL,
    "requestId" TEXT,
    "tripId" TEXT,
    "uploaderId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "etag" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlbumPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AlbumPhoto_key_key" ON "AlbumPhoto"("key");

-- CreateIndex
CREATE INDEX "AlbumPhoto_requestId_idx" ON "AlbumPhoto"("requestId");

-- CreateIndex
CREATE INDEX "AlbumPhoto_tripId_idx" ON "AlbumPhoto"("tripId");

-- CreateIndex
CREATE INDEX "AlbumPhoto_uploaderId_idx" ON "AlbumPhoto"("uploaderId");

-- CreateIndex
CREATE INDEX "Report_albumPhotoId_idx" ON "Report"("albumPhotoId");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_albumPhotoId_fkey" FOREIGN KEY ("albumPhotoId") REFERENCES "AlbumPhoto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "Request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one owner (Prisma cannot express CHECKs).
ALTER TABLE "AlbumPhoto" ADD CONSTRAINT "AlbumPhoto_one_owner" CHECK (("requestId" IS NULL) <> ("tripId" IS NULL));
