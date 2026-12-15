-- CreateEnum
CREATE TYPE "LeaveType" AS ENUM ('VACATION', 'TIME_OFF_IN_LIEU', 'SICK', 'SPECIAL', 'VOCATIONAL_SCHOOL', 'OTHER');

-- AlterTable: existing bookings stay vacation
ALTER TABLE "leave_requests" ADD COLUMN "leave_type" "LeaveType" NOT NULL DEFAULT 'VACATION';
