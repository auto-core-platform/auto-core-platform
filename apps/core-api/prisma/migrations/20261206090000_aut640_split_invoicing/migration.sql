
-- DropIndex
DROP INDEX "invoices_tenant_id_workshop_order_id_key";

-- AlterTable
ALTER TABLE "finance_settings" ADD COLUMN     "split_invoicing_enabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "cost_bearer" "CostBearer" NOT NULL DEFAULT 'CUSTOMER',
ADD COLUMN     "warranty_claim_id" TEXT;

-- AlterTable
ALTER TABLE "workshop_tasks" ADD COLUMN     "cost_bearer" "CostBearer" NOT NULL DEFAULT 'CUSTOMER',
ADD COLUMN     "warranty_claim_id" TEXT;

-- AlterTable
ALTER TABLE "workshop_task_line_items" ADD COLUMN     "cost_bearer" "CostBearer",
ADD COLUMN     "customer_share_pct" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "cost_bearer_payers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "cost_bearer" "CostBearer" NOT NULL,
    "brand_id" INTEGER,
    "payer_customer_id" TEXT NOT NULL,
    "labor_price_group_id" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cost_bearer_payers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cost_bearer_payers_tenant_id_cost_bearer_idx" ON "cost_bearer_payers"("tenant_id", "cost_bearer");

-- CreateIndex
CREATE UNIQUE INDEX "cost_bearer_payers_tenant_id_id_key" ON "cost_bearer_payers"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_workshop_order_id_idx" ON "invoices"("tenant_id", "workshop_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_workshop_order_id_cost_bearer_customer_i_key" ON "invoices"("tenant_id", "workshop_order_id", "cost_bearer", "customer_id");

-- CreateIndex
CREATE INDEX "workshop_tasks_tenant_id_warranty_claim_id_idx" ON "workshop_tasks"("tenant_id", "warranty_claim_id");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_warranty_claim_id_fkey" FOREIGN KEY ("tenant_id", "warranty_claim_id") REFERENCES "warranty_claims"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_tasks" ADD CONSTRAINT "workshop_tasks_tenant_id_warranty_claim_id_fkey" FOREIGN KEY ("tenant_id", "warranty_claim_id") REFERENCES "warranty_claims"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_payer_customer_id_fkey" FOREIGN KEY ("tenant_id", "payer_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_labor_price_group_id_fkey" FOREIGN KEY ("tenant_id", "labor_price_group_id") REFERENCES "labor_price_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AUT-640 expand/contract: the 1:1 order<->invoice unique index is replaced by "at most one invoice per
-- (order, cost bearer, payer)". Every existing row satisfies it (they were unique per order and
-- cost_bearer defaults to CUSTOMER), so reads and old clients keep working. Deploy order: apply this
-- migration first, then the API (it writes invoices.cost_bearer only when split invoicing is on).

-- Payer configuration: one default payer per cost bearer and one per (cost bearer, brand).
CREATE UNIQUE INDEX "cost_bearer_payers_default_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer") WHERE "brand_id" IS NULL;
CREATE UNIQUE INDEX "cost_bearer_payers_brand_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer", "brand_id") WHERE "brand_id" IS NOT NULL;

ALTER TABLE "cost_bearer_payers"
  ADD CONSTRAINT "cost_bearer_payers_payer_bearer_chk" CHECK ("cost_bearer" IN ('WARRANTY', 'GOODWILL'));
ALTER TABLE "workshop_task_line_items"
  ADD CONSTRAINT "workshop_task_line_items_customer_share_pct_chk"
  CHECK ("customer_share_pct" IS NULL OR ("customer_share_pct" >= 0 AND "customer_share_pct" <= 100));
