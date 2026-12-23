-- AUT-3702: phone confirmation of supplier IBAN changes.
ALTER TABLE "vendors" ADD COLUMN "bank_confirmation_id" TEXT;

CREATE TABLE "vendor_bank_confirmations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "confirmed_on" DATE NOT NULL,
    "actor_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_bank_confirmations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "vendor_bank_confirmations_tenant_id_vendor_id_idx" ON "vendor_bank_confirmations"("tenant_id", "vendor_id");

ALTER TABLE "vendor_bank_confirmations" ADD CONSTRAINT "vendor_bank_confirmations_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
