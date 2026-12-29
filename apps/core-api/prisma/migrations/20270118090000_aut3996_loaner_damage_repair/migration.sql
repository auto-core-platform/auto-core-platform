-- AUT-3996: repaired flag, damage order and cost bearer on loaner damages.
CREATE TYPE "LoanerDamageCostBearer" AS ENUM ('CUSTOMER', 'INSURANCE', 'COMPANY');

ALTER TABLE "loaner_vehicle_damages"
  ADD COLUMN "repaired_at" TIMESTAMP(3),
  ADD COLUMN "repair_order_id" TEXT,
  ADD COLUMN "cost_bearer" "LoanerDamageCostBearer";
