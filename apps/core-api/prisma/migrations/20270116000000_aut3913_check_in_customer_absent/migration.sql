-- AUT-3913: check-in completed by staff while the customer is not present.
CREATE TYPE "WorkshopCheckInAbsenceReason" AS ENUM ('KEY_DROP', 'TOWING', 'DRIVER');

ALTER TABLE "workshop_check_ins"
  ADD COLUMN "customer_absent_reason" "WorkshopCheckInAbsenceReason";
