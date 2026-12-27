-- CreateEnum
CREATE TYPE "InvoiceDeliveryChannel" AS ENUM ('EMAIL', 'HANDED_OVER');
CREATE TYPE "InvoiceDeliveryState" AS ENUM ('SENDING', 'SENT', 'UNCONFIRMED');

-- CreateTable
CREATE TABLE "invoice_deliveries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "channel" "InvoiceDeliveryChannel" NOT NULL,
    "state" "InvoiceDeliveryState" NOT NULL,
    "recipient_email" TEXT,
    "request_key" TEXT NOT NULL,
    "created_by" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_deliveries_tenant_id_invoice_id_request_key_key"
    ON "invoice_deliveries"("tenant_id", "invoice_id", "request_key");
-- A second send of the same invoice waits until the running one has finished.
CREATE UNIQUE INDEX "invoice_deliveries_one_sending_key"
    ON "invoice_deliveries"("tenant_id", "invoice_id") WHERE "state" = 'SENDING';

ALTER TABLE "invoice_deliveries" ADD CONSTRAINT "invoice_deliveries_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_deliveries" ADD CONSTRAINT "invoice_deliveries_tenant_id_invoice_id_fkey"
    FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
