-- AUT-3579: tax case of a vehicle purchase, margin-scheme waiver per sale and net cost basis.
CREATE TYPE "VehiclePurchaseTaxBasis" AS ENUM ('PRIVATE_SELLER', 'VAT_SHOWN', 'DEALER_MARGIN', 'EXEMPT_NO_VAT', 'EU_TAX_FREE');

ALTER TABLE "vehicle_purchases"
  ADD COLUMN "tax_basis" "VehiclePurchaseTaxBasis",
  ADD COLUMN "seller_invoice_number" TEXT,
  ADD COLUMN "inventory_role" "VehicleInventoryRole" NOT NULL DEFAULT 'USED';

ALTER TABLE "vehicle_sales"
  ADD COLUMN "margin_waived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "input_vat_snapshot" DECIMAL(12,2);
