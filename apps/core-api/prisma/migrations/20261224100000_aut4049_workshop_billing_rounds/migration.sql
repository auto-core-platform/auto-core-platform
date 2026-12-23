-- AUT-4049: a workshop order can be billed again after a full credit note, and supplemented.
ALTER TABLE "workshop_orders" ADD COLUMN "billing_round" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "invoices" ADD COLUMN "billing_round" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "invoices" ADD COLUMN "fully_credited_at" TIMESTAMP(3);

DROP INDEX "invoices_tenant_id_workshop_order_id_cost_bearer_customer_i_key";
CREATE UNIQUE INDEX "invoices_order_bearer_payer_round_key"
  ON "invoices" ("tenant_id", "workshop_order_id", "cost_bearer", "customer_id", "billing_round");
