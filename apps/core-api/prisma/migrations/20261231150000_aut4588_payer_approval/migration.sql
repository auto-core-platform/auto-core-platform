-- AUT-4588: leasing / fleet company approves a workshop order. Expand only.
CREATE TYPE "WorkshopApproverKind" AS ENUM ('CUSTOMER', 'PAYER', 'CONTACT');

ALTER TABLE "customers"
  ADD COLUMN "requires_order_number" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requires_approval" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "workshop_orders"
  ADD COLUMN "approver_kind" "WorkshopApproverKind" NOT NULL DEFAULT 'CUSTOMER',
  ADD COLUMN "approver_customer_id" TEXT,
  ADD COLUMN "payer_order_number" VARCHAR(100),
  ADD COLUMN "payer_approval_number" VARCHAR(100),
  ADD COLUMN "payer_approval_limit_cents" INTEGER,
  ADD COLUMN "payer_approval_date" DATE,
  ADD COLUMN "payer_approval_name" VARCHAR(120),
  ADD COLUMN "payer_approval_recorded_at" TIMESTAMP(3),
  ADD COLUMN "payer_approval_document_bucket" TEXT,
  ADD COLUMN "payer_approval_document_key" TEXT,
  ADD COLUMN "payer_approval_document_name" TEXT;

ALTER TABLE "workshop_orders"
  ADD CONSTRAINT "workshop_orders_tenant_id_approver_customer_id_fkey"
  FOREIGN KEY ("tenant_id", "approver_customer_id") REFERENCES "customers"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
