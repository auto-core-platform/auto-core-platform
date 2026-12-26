-- AUT-3274: cost type per supplier bill line, preset by the supplier. Expand only, nullable.
CREATE TYPE "PurchaseCostType" AS ENUM ('PARTS', 'FREIGHT', 'RENT', 'ENERGY', 'EXTERNAL_SERVICE', 'OTHER');

ALTER TABLE "vendors" ADD COLUMN "default_cost_type" "PurchaseCostType";

ALTER TABLE "purchase_invoice_lines" ADD COLUMN "cost_type" "PurchaseCostType";
