-- AUT-4240: AT values a swapped-in car at its actual worth; null = the agreed amount (all older rows).
ALTER TABLE "vehicle_purchases" ADD COLUMN "trade_in_actual_value" DECIMAL(12,2);
