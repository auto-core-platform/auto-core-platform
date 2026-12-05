-- AUT-1132: tyre feature flags + prepare lead time (additive, defaults only, no backfill)
ALTER TABLE "tyre_storage_settings"
  ADD COLUMN "tyre_qr_scan_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "tyre_prepare_list_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "tyre_storage_receipt_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "prepare_lead_working_days" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "tyre_storage_settings_prepare_lead_working_days_check"
    CHECK ("prepare_lead_working_days" BETWEEN 1 AND 10);
