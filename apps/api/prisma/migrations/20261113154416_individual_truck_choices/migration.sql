-- AlterTable
ALTER TABLE "inbox_files" ADD COLUMN     "completed_units" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "truck_choices" JSONB NOT NULL DEFAULT '{}';
