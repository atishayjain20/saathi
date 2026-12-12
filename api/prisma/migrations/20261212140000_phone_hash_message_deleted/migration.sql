-- AlterTable
ALTER TABLE "User" ADD COLUMN "phoneHash" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- BannedPhone: the number is no longer the key, because a deleted account is known only by its hash.
ALTER TABLE "BannedPhone" DROP CONSTRAINT "BannedPhone_pkey";
ALTER TABLE "BannedPhone" ADD COLUMN "id" TEXT, ADD COLUMN "phoneHash" TEXT;
UPDATE "BannedPhone" SET "id" = gen_random_uuid()::text;
ALTER TABLE "BannedPhone" ALTER COLUMN "id" SET NOT NULL, ALTER COLUMN "phone" DROP NOT NULL;
ALTER TABLE "BannedPhone" ADD CONSTRAINT "BannedPhone_pkey" PRIMARY KEY ("id");

-- CreateIndex
CREATE UNIQUE INDEX "BannedPhone_phone_key" ON "BannedPhone"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "BannedPhone_phoneHash_key" ON "BannedPhone"("phoneHash");

-- CreateIndex
CREATE INDEX "User_phoneHash_idx" ON "User"("phoneHash");
