-- CreateEnum
CREATE TYPE "BayKind" AS ENUM ('LIFT', 'ALIGNMENT', 'WASH', 'OTHER');

-- AlterTable
ALTER TABLE "bays" ADD COLUMN "kind" "BayKind" NOT NULL DEFAULT 'OTHER';

-- AlterTable
ALTER TABLE "workshop_appointment_types" ADD COLUMN "required_bay_kind" "BayKind";
