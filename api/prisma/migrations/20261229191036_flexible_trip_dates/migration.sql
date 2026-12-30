-- CreateEnum
CREATE TYPE "DateFlex" AS ENUM ('FIXED', 'WEEKENDS', 'ANYTIME');

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "dateFlex" "DateFlex" NOT NULL DEFAULT 'FIXED';
