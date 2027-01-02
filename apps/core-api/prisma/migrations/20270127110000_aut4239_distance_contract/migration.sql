-- AUT-4239: evidence of a distance contract (a private customer's remote order) and its withdrawal.
ALTER TYPE "NotificationEventType" ADD VALUE 'CUSTOMER_WITHDRAWAL_RECEIPT';

CREATE TABLE "workshop_distance_contracts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "approval_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "concluding_customer_id" TEXT NOT NULL,
    "country_iso" VARCHAR(2) NOT NULL,
    "text_version" TEXT NOT NULL,
    "text_sha256" TEXT NOT NULL,
    "texts" JSONB NOT NULL,
    "shown_language" VARCHAR(2),
    "early_start_requested" BOOLEAN NOT NULL DEFAULT false,
    "concluded_at" TIMESTAMP(3) NOT NULL,
    "withdrawal_ends_at" TIMESTAMP(3) NOT NULL,
    "withdrawn_at" TIMESTAMP(3),
    "withdrawal_ip_address" TEXT,
    "withdrawal_user_agent" TEXT,
    "withdrawal_receipt_skip_code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "workshop_distance_contracts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "wdc_tenant_id_uq" ON "workshop_distance_contracts"("tenant_id", "id");
CREATE UNIQUE INDEX "wdc_tenant_approval_uq" ON "workshop_distance_contracts"("tenant_id", "approval_id");
CREATE INDEX "workshop_distance_contracts_tenant_id_idx" ON "workshop_distance_contracts"("tenant_id");
CREATE INDEX "wdc_order_idx" ON "workshop_distance_contracts"("tenant_id", "workshop_order_id");

ALTER TABLE "workshop_distance_contracts" ADD CONSTRAINT "wdc_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workshop_distance_contracts" ADD CONSTRAINT "wdc_approval_fkey" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "workshop_estimate_approvals"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workshop_distance_contracts" ADD CONSTRAINT "wdc_order_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: the evidence never changes and a withdrawal is recorded once.
CREATE FUNCTION "workshop_distance_contract_immutable"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."approval_id" IS DISTINCT FROM OLD."approval_id"
     OR NEW."workshop_order_id" IS DISTINCT FROM OLD."workshop_order_id"
     OR NEW."country_iso" IS DISTINCT FROM OLD."country_iso"
     OR NEW."text_version" IS DISTINCT FROM OLD."text_version"
     OR NEW."text_sha256" IS DISTINCT FROM OLD."text_sha256"
     OR NEW."texts" IS DISTINCT FROM OLD."texts"
     OR NEW."shown_language" IS DISTINCT FROM OLD."shown_language"
     OR NEW."early_start_requested" IS DISTINCT FROM OLD."early_start_requested"
     OR NEW."concluded_at" IS DISTINCT FROM OLD."concluded_at"
     OR NEW."withdrawal_ends_at" IS DISTINCT FROM OLD."withdrawal_ends_at"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'the evidence of a distance contract never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."withdrawn_at" IS NOT NULL AND NEW."withdrawn_at" IS DISTINCT FROM OLD."withdrawn_at" THEN
    RAISE EXCEPTION 'a withdrawal is recorded once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workshop_distance_contract_immutable_trg"
  BEFORE UPDATE ON "workshop_distance_contracts"
  FOR EACH ROW EXECUTE FUNCTION "workshop_distance_contract_immutable"();
