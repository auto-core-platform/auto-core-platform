-- AUT-4500: monthly archive of the Austrian data log with the receipt contents. Expand-only.

ALTER TABLE "cash_registers"
  ADD COLUMN "receipt_failure" TEXT,
  ADD COLUMN "receipt_failed_at" TIMESTAMP(3),
  ADD COLUMN "export_failure" TEXT,
  ADD COLUMN "export_failed_at" TIMESTAMP(3);

ALTER TABLE "register_exports"
  ADD COLUMN "period" TEXT NOT NULL DEFAULT 'FINAL',
  ADD COLUMN "receipts_content" TEXT,
  ADD COLUMN "receipts_sha256" TEXT;

CREATE UNIQUE INDEX "register_exports_tenant_id_register_id_period_key"
  ON "register_exports"("tenant_id", "register_id", "period");
DROP INDEX "register_exports_tenant_id_register_id_key";

-- An archived export is written once and never changed.
CREATE FUNCTION guard_register_export()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'an archived register export never changes' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "register_exports_guard"
BEFORE UPDATE OR DELETE ON "register_exports"
FOR EACH ROW
EXECUTE FUNCTION guard_register_export();
