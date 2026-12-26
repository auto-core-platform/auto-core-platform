-- AUT-1082: dunning notices (approval, snapshot, MA- number series, delete protection).

-- CreateTable
CREATE TABLE "dunning_approvals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "dropped" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dunning_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dunning_notices" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "notice_number" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "notice_date" DATE NOT NULL,
    "snapshot" JSONB NOT NULL,
    "retain_until" DATE NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "approved_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dunning_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dunning_notice_positions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "notice_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "holds_b2b_flat_fee" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "dunning_notice_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dunning_notice_sequences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "current" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "dunning_notice_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "dunning_approvals_tenant_id_id_key" ON "dunning_approvals"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_approvals_tenant_id_idempotency_key_key" ON "dunning_approvals"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "dunning_notices_tenant_id_customer_id_idx" ON "dunning_notices"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "dunning_notices_tenant_id_approval_id_idx" ON "dunning_notices"("tenant_id", "approval_id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_notices_tenant_id_id_key" ON "dunning_notices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_notices_tenant_id_notice_number_key" ON "dunning_notices"("tenant_id", "notice_number");

-- CreateIndex
CREATE INDEX "dunning_notice_positions_tenant_id_invoice_id_idx" ON "dunning_notice_positions"("tenant_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_notice_positions_tenant_id_id_key" ON "dunning_notice_positions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_notice_positions_tenant_id_notice_id_invoice_id_key" ON "dunning_notice_positions"("tenant_id", "notice_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "dunning_notice_sequences_tenant_id_year_key" ON "dunning_notice_sequences"("tenant_id", "year");

-- AddForeignKey
ALTER TABLE "dunning_approvals" ADD CONSTRAINT "dunning_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notices" ADD CONSTRAINT "dunning_notices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notices" ADD CONSTRAINT "dunning_notices_tenant_id_approval_id_fkey" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "dunning_approvals"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notices" ADD CONSTRAINT "dunning_notices_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notices" ADD CONSTRAINT "dunning_notices_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notice_positions" ADD CONSTRAINT "dunning_notice_positions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notice_positions" ADD CONSTRAINT "dunning_notice_positions_tenant_id_notice_id_fkey" FOREIGN KEY ("tenant_id", "notice_id") REFERENCES "dunning_notices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notice_positions" ADD CONSTRAINT "dunning_notice_positions_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dunning_notice_sequences" ADD CONSTRAINT "dunning_notice_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One B2B flat fee (§ 458 UGB) per invoice across all notices that are not cancelled.
CREATE UNIQUE INDEX "dunning_notice_positions_b2b_flat_fee_key"
  ON "dunning_notice_positions"("tenant_id", "invoice_id") WHERE "holds_b2b_flat_fee";

-- Retention (AUT-1073 Vorgabe 7): no delete before `retain_until` has passed. Purge/clean-db set
-- set_config('acp.allow_purge', 'on', true) inside their transaction (same pattern as AUT-628).
CREATE FUNCTION prevent_dunning_notice_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."retain_until" >= CURRENT_DATE THEN
      RAISE EXCEPTION 'dunning_notices is retained until % (delete blocked)', OLD."retain_until"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  -- Only a customer merge (customer_id) and a cancellation (set once) may change a stored notice.
  IF (to_jsonb(NEW) - 'customer_id' - 'cancelled_at') IS DISTINCT FROM (to_jsonb(OLD) - 'customer_id' - 'cancelled_at')
    OR (OLD."cancelled_at" IS NOT NULL AND NEW."cancelled_at" IS DISTINCT FROM OLD."cancelled_at")
  THEN
    RAISE EXCEPTION 'dunning_notices is immutable (update blocked)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER dunning_notices_protect
  BEFORE UPDATE OR DELETE ON "dunning_notices"
  FOR EACH ROW EXECUTE FUNCTION prevent_dunning_notice_mutation();

CREATE FUNCTION prevent_dunning_notice_position_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1 FROM "dunning_notices" n WHERE n."id" = OLD."notice_id" AND n."retain_until" >= CURRENT_DATE
    ) THEN
      RAISE EXCEPTION 'dunning_notice_positions is retained (delete blocked)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  -- Only the release of the flat fee by a cancellation.
  IF (to_jsonb(NEW) - 'holds_b2b_flat_fee') IS DISTINCT FROM (to_jsonb(OLD) - 'holds_b2b_flat_fee')
    OR (NEW."holds_b2b_flat_fee" AND NOT OLD."holds_b2b_flat_fee")
  THEN
    RAISE EXCEPTION 'dunning_notice_positions is immutable (update blocked)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER dunning_notice_positions_protect
  BEFORE UPDATE OR DELETE ON "dunning_notice_positions"
  FOR EACH ROW EXECUTE FUNCTION prevent_dunning_notice_position_mutation();

CREATE FUNCTION release_cancelled_dunning_flat_fee()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "dunning_notice_positions" SET "holds_b2b_flat_fee" = false
    WHERE "tenant_id" = NEW."tenant_id" AND "notice_id" = NEW."id" AND "holds_b2b_flat_fee";
  RETURN NEW;
END;
$$;

CREATE TRIGGER dunning_notices_release_flat_fee
  AFTER UPDATE OF "cancelled_at" ON "dunning_notices"
  FOR EACH ROW WHEN (OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL)
  EXECUTE FUNCTION release_cancelled_dunning_flat_fee();
