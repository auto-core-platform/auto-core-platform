-- AUT-2821: merging two customers.
CREATE TABLE "customer_merges" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "source_customer_id" TEXT NOT NULL,
  "target_customer_id" TEXT NOT NULL,
  "merged_by_user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_merges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_merges_tenant_id_id_key" ON "customer_merges"("tenant_id", "id");
CREATE UNIQUE INDEX "customer_merges_tenant_id_source_customer_id_key" ON "customer_merges"("tenant_id", "source_customer_id");
CREATE INDEX "customer_merges_tenant_id_target_customer_id_idx" ON "customer_merges"("tenant_id", "target_customer_id");

ALTER TABLE "customer_merges" ADD CONSTRAINT "customer_merges_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_merges" ADD CONSTRAINT "customer_merges_tenant_id_target_customer_id_fkey"
  FOREIGN KEY ("tenant_id", "target_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Write-once records stay write-once. Their customer reference may only follow a recorded merge (same tenant,
-- old id -> the merge target); every other column keeps the previous rule.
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

CREATE OR REPLACE FUNCTION "privacy_notice_receipt_append_only"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."controller_legal_entity_id" IS DISTINCT FROM OLD."controller_legal_entity_id"
     OR (NEW."customer_id" IS DISTINCT FROM OLD."customer_id" AND NOT EXISTS (
       SELECT 1 FROM "customer_merges" m
       WHERE m."tenant_id" = OLD."tenant_id"
         AND m."source_customer_id" = OLD."customer_id"
         AND m."target_customer_id" = NEW."customer_id"))
     OR NEW."template_version_id" IS DISTINCT FROM OLD."template_version_id"
     OR NEW."notice_text_version" IS DISTINCT FROM OLD."notice_text_version"
     OR NEW."notice_sha256" IS DISTINCT FROM OLD."notice_sha256"
     OR NEW."language" IS DISTINCT FROM OLD."language"
     OR NEW."supplied_at" IS DISTINCT FROM OLD."supplied_at"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."delivery_channel" IS DISTINCT FROM OLD."delivery_channel"
     OR NEW."signature_request_id" IS DISTINCT FROM OLD."signature_request_id"
     OR NEW."evidence" IS DISTINCT FROM OLD."evidence"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'customer_privacy_notice_receipts is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
