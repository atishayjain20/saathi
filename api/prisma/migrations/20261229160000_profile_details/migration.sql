-- CreateEnum
CREATE TYPE "TravelStyle" AS ENUM ('BUDGET', 'MID_RANGE', 'LUXURY');

-- CreateEnum
CREATE TYPE "SleepHabit" AS ENUM ('EARLY_RISER', 'NIGHT_OWL');

-- CreateEnum
CREATE TYPE "HabitFrequency" AS ENUM ('NO', 'SOMETIMES', 'YES');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "drinking" "HabitFrequency",
ADD COLUMN     "instagram" TEXT,
ADD COLUMN     "interests" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "prompts" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "sleepHabit" "SleepHabit",
ADD COLUMN     "smoking" "HabitFrequency",
ADD COLUMN     "travelStyle" "TravelStyle";
