-- AUT-4688: how a paid back vehicle deposit left the dealer (bank transfer or cash register).
ALTER TABLE "vehicle_deposits" ADD COLUMN "paid_back_method" "PaymentMethod";

ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_paid_back_method_check"
  CHECK ("paid_back_method" IS NULL OR ("status" = 'PAID_BACK' AND "paid_back_method" IN ('BANK_TRANSFER', 'CASH')));
