-- AUT-4672: an export run can be taken back.
ALTER TABLE "accounting_exports"
  ADD COLUMN "withdrawn_at" TIMESTAMP(3),
  ADD COLUMN "withdrawn_by_user_id" TEXT,
  ADD COLUMN "withdrawn_reason" TEXT;
