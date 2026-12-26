-- AUT-4371: a credit memo of the imported history names the invoice it corrects.
ALTER TABLE "legacy_documents" ADD COLUMN "corrected_doc_no" TEXT;

CREATE INDEX "legacy_documents_tenant_id_source_system_doc_no_idx" ON "legacy_documents"("tenant_id", "source_system", "doc_no");
CREATE INDEX "legacy_documents_tenant_id_source_system_corrected_doc_no_idx" ON "legacy_documents"("tenant_id", "source_system", "corrected_doc_no");

-- The new column is write-once like the rest; the other rules are unchanged (customer merge, AUT-2821).
CREATE OR REPLACE FUNCTION prevent_legacy_document_write_once()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'legacy documents are write-once (delete blocked)'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF (
    NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
    OR NEW."site_id" IS DISTINCT FROM OLD."site_id"
    OR NEW."legal_entity_id" IS DISTINCT FROM OLD."legal_entity_id"
    OR NEW."source_system" IS DISTINCT FROM OLD."source_system"
    OR NEW."external_id" IS DISTINCT FROM OLD."external_id"
    OR NEW."doc_type" IS DISTINCT FROM OLD."doc_type"
    OR NEW."origin" IS DISTINCT FROM OLD."origin"
    OR NEW."doc_no" IS DISTINCT FROM OLD."doc_no"
    OR NEW."doc_date" IS DISTINCT FROM OLD."doc_date"
    OR NEW."order_no" IS DISTINCT FROM OLD."order_no"
    OR NEW."corrected_doc_no" IS DISTINCT FROM OLD."corrected_doc_no"
    OR (NEW."customer_id" IS DISTINCT FROM OLD."customer_id" AND NOT EXISTS (
      SELECT 1 FROM "customer_merges" m
      WHERE m."tenant_id" = OLD."tenant_id"
        AND m."source_customer_id" = OLD."customer_id"
        AND m."target_customer_id" = NEW."customer_id"))
    OR (NEW."bill_to_customer_id" IS DISTINCT FROM OLD."bill_to_customer_id" AND NOT EXISTS (
      SELECT 1 FROM "customer_merges" m
      WHERE m."tenant_id" = OLD."tenant_id"
        AND m."source_customer_id" = OLD."bill_to_customer_id"
        AND m."target_customer_id" = NEW."bill_to_customer_id"))
    OR NEW."vehicle_id" IS DISTINCT FROM OLD."vehicle_id"
    OR NEW."vin_snapshot" IS DISTINCT FROM OLD."vin_snapshot"
    OR NEW."mileage" IS DISTINCT FROM OLD."mileage"
    OR NEW."currency" IS DISTINCT FROM OLD."currency"
    OR NEW."net_total" IS DISTINCT FROM OLD."net_total"
    OR NEW."vat_total" IS DISTINCT FROM OLD."vat_total"
    OR NEW."gross_total" IS DISTINCT FROM OLD."gross_total"
    OR NEW."remaining_amount" IS DISTINCT FROM OLD."remaining_amount"
    OR NEW."due_date" IS DISTINCT FROM OLD."due_date"
    OR NEW."payload_json" IS DISTINCT FROM OLD."payload_json"
    OR NEW."payload_sha256" IS DISTINCT FROM OLD."payload_sha256"
    OR NEW."file_ref" IS DISTINCT FROM OLD."file_ref"
    OR NEW."file_sha256" IS DISTINCT FROM OLD."file_sha256"
    OR NEW."retain_until" IS DISTINCT FROM OLD."retain_until"
    OR NEW."import_job_id" IS DISTINCT FROM OLD."import_job_id"
    OR NEW."migration_run_id" IS DISTINCT FROM OLD."migration_run_id"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'legacy documents are write-once (update blocked)'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
