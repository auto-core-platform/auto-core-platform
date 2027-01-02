-- AUT-4911: "do not pay" mark of an incoming bill with reason, optional amount and end date.
CREATE TYPE "PurchaseInvoiceHoldReason" AS ENUM ('GOODS_DAMAGED', 'WRONG_QUANTITY', 'WRONG_PRICE', 'CREDIT_NOTE_EXPECTED', 'OTHER');

ALTER TABLE "purchase_invoice_payments" ADD COLUMN "despite_hold" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "purchase_invoice_holds" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_invoice_id" TEXT NOT NULL,
    "reason" "PurchaseInvoiceHoldReason" NOT NULL,
    "note" VARCHAR(500),
    "amount" DECIMAL(10,2),
    "hold_until" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_user_id" TEXT,
    "released_at" TIMESTAMP(3),
    "released_by_user_id" TEXT,
    "release_note" VARCHAR(500),

    CONSTRAINT "purchase_invoice_holds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_invoice_holds_tenant_id_id_key" ON "purchase_invoice_holds"("tenant_id", "id");
CREATE INDEX "purchase_invoice_holds_tenant_id_purchase_invoice_id_releas_idx" ON "purchase_invoice_holds"("tenant_id", "purchase_invoice_id", "released_at");
CREATE INDEX "purchase_invoice_holds_created_by_user_id_idx" ON "purchase_invoice_holds"("created_by_user_id");
CREATE INDEX "purchase_invoice_holds_released_by_user_id_idx" ON "purchase_invoice_holds"("released_by_user_id");

ALTER TABLE "purchase_invoice_holds" ADD CONSTRAINT "purchase_invoice_holds_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_holds" ADD CONSTRAINT "purchase_invoice_holds_tenant_id_purchase_invoice_id_fkey" FOREIGN KEY ("tenant_id", "purchase_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_holds" ADD CONSTRAINT "purchase_invoice_holds_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_holds" ADD CONSTRAINT "purchase_invoice_holds_released_by_user_id_fkey" FOREIGN KEY ("released_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
