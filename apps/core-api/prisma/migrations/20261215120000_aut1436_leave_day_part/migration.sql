-- AUT-1436: half-day leave (single-day bookings: morning / afternoon).
CREATE TYPE "LeaveDayPart" AS ENUM ('FULL', 'MORNING', 'AFTERNOON');

ALTER TABLE "leave_requests" ADD COLUMN "day_part" "LeaveDayPart" NOT NULL DEFAULT 'FULL';
