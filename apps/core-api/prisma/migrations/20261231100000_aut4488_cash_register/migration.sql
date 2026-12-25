-- AUT-4488: ACP as cash register (ADR-0057). Expand-only.
-- Signed movements and closed days are frozen by triggers. Purge and clean-db may delete
-- only inside a transaction with: SELECT set_config('acp.allow_purge', 'on', true);

CREATE TYPE "VatTaxation" AS ENUM ('AGREED', 'RECEIVED');

CREATE TYPE "CashRegisterState" AS ENUM ('PENDING_SETUP', 'ACTIVE', 'OUTAGE', 'DECOMMISSIONED');

CREATE TYPE "CashMovementState" AS ENUM ('DRAFT', 'PENDING', 'SIGNED', 'UNSIGNED_TSE_FAILURE', 'CANCELLED', 'NOT_REQUIRED');

CREATE TYPE "CashBusinessCase" AS ENUM ('FORDERUNGSAUFLOESUNG', 'GELDTRANSIT', 'AUSZAHLUNG', 'PRIVATEINLAGE', 'PRIVATENTNAHME', 'EINZAHLUNG', 'DIFFERENZ_SOLL_IST', 'ANZAHLUNGSEINSTELLUNG');

CREATE TYPE "CashTenderKind" AS ENUM ('CASH', 'CARD');

CREATE TYPE "CashClosingExportState" AS ENUM ('PENDING', 'SENT', 'COMPLETED', 'ERROR');

CREATE TYPE "RegisterOutageKind" AS ENUM ('TSE', 'ACP', 'PRINTER');

ALTER TYPE "RksvMode" ADD VALUE 'REQUIRED_ACP_TSE';

ALTER TABLE "legal_entities" ADD COLUMN     "vat_taxation" "VatTaxation";

ALTER TABLE "payments" ADD COLUMN     "cash_movement_id" TEXT;

CREATE TABLE "cash_registers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "country" "LegalEntityCountry" NOT NULL,
    "name" TEXT NOT NULL,
    "serial_number" TEXT,
    "provider_unit_id" TEXT,
    "provider_register_id" TEXT,
    "env" "FiscalRegisterEnv" NOT NULL,
    "state" "CashRegisterState" NOT NULL DEFAULT 'PENDING_SETUP',
    "secret_ref" TEXT,
    "in_use_from" TIMESTAMP(3),
    "in_use_until" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_registers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_movements" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "country" "LegalEntityCountry" NOT NULL,
    "number" INTEGER NOT NULL,
    "signing_state" "CashMovementState" NOT NULL DEFAULT 'DRAFT',
    "user_id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT,
    "request_body" JSONB,
    "response_body" JSONB,
    "tse_data" JSONB,
    "error_text" TEXT,
    "late_answer" JSONB,
    "late_answer_at" TIMESTAMP(3),
    "closing_id" TEXT,
    "corrects_movement_id" TEXT,
    "original_time" TIMESTAMP(3),
    "original_receipt_number" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_movements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_movement_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "movement_id" TEXT NOT NULL,
    "business_case" "CashBusinessCase" NOT NULL,
    "vat_key" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "invoice_id" TEXT,
    "credit_note_id" TEXT,
    "deposit_reference_id" TEXT,
    "old_document_number" TEXT,
    "old_document_date" DATE,
    "old_document_customer_name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_movement_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_movement_tenders" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "movement_id" TEXT NOT NULL,
    "kind" "CashTenderKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_movement_tenders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_closings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "opening_cash" DECIMAL(12,2) NOT NULL,
    "expected_cash" DECIMAL(12,2) NOT NULL,
    "counted_cash" DECIMAL(12,2) NOT NULL,
    "difference" DECIMAL(12,2) NOT NULL,
    "difference_note" TEXT,
    "totals" JSONB NOT NULL,
    "user_id" TEXT NOT NULL,
    "export_state" "CashClosingExportState" NOT NULL DEFAULT 'PENDING',
    "created_txid" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_closings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "register_outages" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "kind" "RegisterOutageKind" NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "register_outages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "cash_registers_tenant_id_site_id_idx" ON "cash_registers"("tenant_id", "site_id");

CREATE UNIQUE INDEX "cash_registers_tenant_id_id_key" ON "cash_registers"("tenant_id", "id");

CREATE UNIQUE INDEX "cash_registers_tenant_id_site_id_id_key" ON "cash_registers"("tenant_id", "site_id", "id");

CREATE UNIQUE INDEX "cash_registers_tenant_id_site_id_id_country_key" ON "cash_registers"("tenant_id", "site_id", "id", "country");

CREATE INDEX "cash_movements_tenant_id_register_id_signing_state_idx" ON "cash_movements"("tenant_id", "register_id", "signing_state");

CREATE INDEX "cash_movements_tenant_id_closing_id_idx" ON "cash_movements"("tenant_id", "closing_id");

CREATE UNIQUE INDEX "cash_movements_tenant_id_id_key" ON "cash_movements"("tenant_id", "id");

CREATE UNIQUE INDEX "cash_movements_tenant_id_site_id_id_key" ON "cash_movements"("tenant_id", "site_id", "id");

CREATE UNIQUE INDEX "cash_movements_tenant_id_register_id_number_key" ON "cash_movements"("tenant_id", "register_id", "number");

CREATE UNIQUE INDEX "cash_movements_tenant_id_idempotency_key_key" ON "cash_movements"("tenant_id", "idempotency_key");

CREATE UNIQUE INDEX "cash_movements_tenant_id_corrects_movement_id_key" ON "cash_movements"("tenant_id", "corrects_movement_id");

CREATE INDEX "cash_movement_lines_tenant_id_movement_id_idx" ON "cash_movement_lines"("tenant_id", "movement_id");

CREATE INDEX "cash_movement_lines_tenant_id_invoice_id_idx" ON "cash_movement_lines"("tenant_id", "invoice_id");

CREATE INDEX "cash_movement_lines_tenant_id_credit_note_id_idx" ON "cash_movement_lines"("tenant_id", "credit_note_id");

CREATE UNIQUE INDEX "cash_movement_lines_tenant_id_id_key" ON "cash_movement_lines"("tenant_id", "id");

CREATE UNIQUE INDEX "cash_movement_tenders_tenant_id_id_key" ON "cash_movement_tenders"("tenant_id", "id");

CREATE UNIQUE INDEX "cash_movement_tenders_tenant_id_movement_id_kind_key" ON "cash_movement_tenders"("tenant_id", "movement_id", "kind");

CREATE UNIQUE INDEX "cash_closings_tenant_id_id_key" ON "cash_closings"("tenant_id", "id");

CREATE UNIQUE INDEX "cash_closings_tenant_id_register_id_id_key" ON "cash_closings"("tenant_id", "register_id", "id");

CREATE UNIQUE INDEX "cash_closings_tenant_id_register_id_number_key" ON "cash_closings"("tenant_id", "register_id", "number");

CREATE INDEX "register_outages_tenant_id_register_id_started_at_idx" ON "register_outages"("tenant_id", "register_id", "started_at");

CREATE UNIQUE INDEX "register_outages_tenant_id_id_key" ON "register_outages"("tenant_id", "id");

CREATE INDEX "payments_tenant_id_cash_movement_id_idx" ON "payments"("tenant_id", "cash_movement_id");

ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_cash_movement_id_fkey" FOREIGN KEY ("tenant_id", "cash_movement_id") REFERENCES "cash_movements"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenant_id_site_id_register_id_country_fkey" FOREIGN KEY ("tenant_id", "site_id", "register_id", "country") REFERENCES "cash_registers"("tenant_id", "site_id", "id", "country") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenant_id_register_id_closing_id_fkey" FOREIGN KEY ("tenant_id", "register_id", "closing_id") REFERENCES "cash_closings"("tenant_id", "register_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tenant_id_corrects_movement_id_fkey" FOREIGN KEY ("tenant_id", "corrects_movement_id") REFERENCES "cash_movements"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_tenant_id_site_id_movement_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "movement_id") REFERENCES "cash_movements"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_tenant_id_credit_note_id_fkey" FOREIGN KEY ("tenant_id", "credit_note_id") REFERENCES "credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_tenders" ADD CONSTRAINT "cash_movement_tenders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_movement_tenders" ADD CONSTRAINT "cash_movement_tenders_tenant_id_site_id_movement_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "movement_id") REFERENCES "cash_movements"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_tenant_id_site_id_register_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "register_id") REFERENCES "cash_registers"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "register_outages" ADD CONSTRAINT "register_outages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "register_outages" ADD CONSTRAINT "register_outages_tenant_id_site_id_register_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "register_id") REFERENCES "cash_registers"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Germany: serial number chosen by ACP (at most 70 characters, no "/" or "_"), unique.
-- Austria: given by the provider, unique per legal entity.
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_de_serial_check"
  CHECK ("country" <> 'DE' OR ("serial_number" IS NOT NULL AND char_length("serial_number") BETWEEN 1 AND 70 AND "serial_number" !~ '[/_]'));
CREATE UNIQUE INDEX "cash_registers_de_serial_key" ON "cash_registers"("serial_number") WHERE "country" = 'DE';
CREATE UNIQUE INDEX "cash_registers_at_serial_key" ON "cash_registers"("tenant_id", "legal_entity_id", "serial_number") WHERE "country" = 'AT';
CREATE UNIQUE INDEX "cash_registers_site_name_key" ON "cash_registers"("tenant_id", "site_id", "name") WHERE "state" <> 'DECOMMISSIONED';

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_not_required_at_check"
  CHECK ("signing_state" <> 'NOT_REQUIRED' OR "country" = 'AT');

-- A line refers to at most one ACP document, or instead carries number, date and customer of an old one.
ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_reference_check"
  CHECK (
    num_nonnulls("invoice_id", "credit_note_id", "deposit_reference_id") <= 1
    AND num_nonnulls("old_document_number", "old_document_date", "old_document_customer_name") IN (0, 3)
    AND ("old_document_number" IS NULL OR num_nonnulls("invoice_id", "credit_note_id", "deposit_reference_id") = 0)
  );

-- A movement starts as DRAFT and is frozen as soon as it has left it. Columns that are not
-- listed as writable for the current state can never change, including columns added later.
CREATE FUNCTION guard_cash_movement()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  writable text[];
  once text;
  closing record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'cash movements are never deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."signing_state" <> 'DRAFT' OR NEW."closing_id" IS NOT NULL THEN
      RAISE EXCEPTION 'a cash movement starts as an open DRAFT' USING ERRCODE = 'check_violation';
    END IF;
    -- Waits for a closing that is being written for this register.
    PERFORM 1 FROM "cash_registers" WHERE "id" = NEW."register_id" FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM "cash_closings"
      WHERE "tenant_id" = NEW."tenant_id" AND "register_id" = NEW."register_id" AND "period_end" >= NEW."started_at"
    ) THEN
      RAISE EXCEPTION 'no movement can be added to a closed period' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- The tenant purge clears the self-reference of corrections before it deletes (as in AUT-1048).
  IF current_setting('acp.allow_purge', true) = 'on'
    AND NEW."corrects_movement_id" IS NULL
    AND (to_jsonb(NEW) - 'corrects_movement_id') = (to_jsonb(OLD) - 'corrects_movement_id') THEN
    RETURN NEW;
  END IF;

  IF ROW(NEW."id", NEW."tenant_id", NEW."site_id", NEW."register_id", NEW."country", NEW."number",
         NEW."idempotency_key", NEW."user_id", NEW."started_at", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."tenant_id", OLD."site_id", OLD."register_id", OLD."country", OLD."number",
         OLD."idempotency_key", OLD."user_id", OLD."started_at", OLD."createdAt") THEN
    RAISE EXCEPTION 'identity of a cash movement never changes' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."signing_state" = 'DRAFT' THEN
    IF NEW."closing_id" IS NOT NULL OR NEW."signing_state" NOT IN ('DRAFT', 'PENDING', 'CANCELLED', 'NOT_REQUIRED') THEN
      RAISE EXCEPTION 'a DRAFT cash movement becomes PENDING, CANCELLED or NOT_REQUIRED' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signing_state" IN ('PENDING', 'NOT_REQUIRED') AND (
      SELECT COALESCE(SUM("amount"), 0) FROM "cash_movement_lines" WHERE "movement_id" = NEW."id"
    ) <> (
      SELECT COALESCE(SUM("amount"), 0) FROM "cash_movement_tenders" WHERE "movement_id" = NEW."id"
    ) THEN
      RAISE EXCEPTION 'lines and tenders of a cash movement differ' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."signing_state" = 'PENDING' THEN
    writable := ARRAY['signing_state', 'response_body', 'tse_data', 'error_text'];
    IF NEW."signing_state" NOT IN ('PENDING', 'SIGNED', 'UNSIGNED_TSE_FAILURE') THEN
      RAISE EXCEPTION 'a PENDING cash movement becomes SIGNED or UNSIGNED_TSE_FAILURE' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."signing_state" = 'UNSIGNED_TSE_FAILURE' THEN
    writable := ARRAY['closing_id', 'late_answer', 'late_answer_at'];
  ELSE
    writable := ARRAY['closing_id'];
  END IF;

  IF (to_jsonb(NEW) - writable - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - writable - 'updatedAt') THEN
    RAISE EXCEPTION 'cash movement is frozen in state %', OLD."signing_state" USING ERRCODE = 'check_violation';
  END IF;
  FOREACH once IN ARRAY writable LOOP
    IF once <> 'signing_state' AND to_jsonb(OLD) ->> once IS NOT NULL
       AND to_jsonb(NEW) -> once IS DISTINCT FROM to_jsonb(OLD) -> once THEN
      RAISE EXCEPTION 'cash movement column % is written once', once USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  IF NEW."closing_id" IS DISTINCT FROM OLD."closing_id" THEN
    SELECT "created_txid", "period_end" INTO closing FROM "cash_closings" WHERE "id" = NEW."closing_id";
    IF closing."created_txid" IS DISTINCT FROM txid_current() OR NEW."started_at" > closing."period_end" THEN
      RAISE EXCEPTION 'a closed day takes no further movement' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "cash_movements_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "cash_movements"
FOR EACH ROW
EXECUTE FUNCTION guard_cash_movement();

-- Lines and tenders only change while their movement is a DRAFT.
CREATE FUNCTION guard_cash_movement_part()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_ids text[];
  parent_id text;
  state "CashMovementState";
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    parent_ids := ARRAY[NEW."movement_id"];
  ELSIF TG_OP = 'DELETE' THEN
    parent_ids := ARRAY[OLD."movement_id"];
  ELSE
    parent_ids := ARRAY[OLD."movement_id", NEW."movement_id"];
  END IF;
  FOREACH parent_id IN ARRAY parent_ids LOOP
    SELECT "signing_state" INTO state FROM "cash_movements" WHERE "id" = parent_id FOR SHARE;
    IF state IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION 'lines and tenders are frozen once the movement left DRAFT' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "cash_movement_lines_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "cash_movement_lines"
FOR EACH ROW
EXECUTE FUNCTION guard_cash_movement_part();

CREATE TRIGGER "cash_movement_tenders_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "cash_movement_tenders"
FOR EACH ROW
EXECUTE FUNCTION guard_cash_movement_part();

-- A closing is written once; afterwards only its export state changes.
CREATE FUNCTION guard_cash_closing()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'cash closings are never deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW."created_txid" := txid_current();
    PERFORM 1 FROM "cash_registers" WHERE "id" = NEW."register_id" FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM "cash_closings"
      WHERE "tenant_id" = NEW."tenant_id" AND "register_id" = NEW."register_id" AND "period_end" > NEW."period_start"
    ) THEN
      RAISE EXCEPTION 'closing periods of a register do not overlap' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - 'export_state' - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'export_state' - 'updatedAt') THEN
    RAISE EXCEPTION 'a closed day never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "cash_closings_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "cash_closings"
FOR EACH ROW
EXECUTE FUNCTION guard_cash_closing();
