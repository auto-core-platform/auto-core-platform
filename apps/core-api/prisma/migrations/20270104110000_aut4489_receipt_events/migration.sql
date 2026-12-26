-- AUT-4489: who printed or offered a register receipt, and when. Expand-only.

CREATE TYPE "CashReceiptEventKind" AS ENUM ('PRINTED', 'NOT_TAKEN', 'SCREEN', 'EMAIL', 'PRINTER_BROKEN');

CREATE TABLE "cash_receipt_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "movement_id" TEXT NOT NULL,
    "kind" "CashReceiptEventKind" NOT NULL,
    "user_id" TEXT NOT NULL,
    "user_name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_receipt_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "cash_receipt_events_tenant_id_movement_id_idx" ON "cash_receipt_events"("tenant_id", "movement_id");

ALTER TABLE "cash_receipt_events" ADD CONSTRAINT "cash_receipt_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_receipt_events" ADD CONSTRAINT "cash_receipt_events_tenant_id_site_id_movement_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "movement_id") REFERENCES "cash_movements"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
