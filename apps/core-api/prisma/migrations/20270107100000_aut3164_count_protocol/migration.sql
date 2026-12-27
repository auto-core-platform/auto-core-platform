-- AUT-3164: stocktake protocol keeps the value fixed at posting and remembers requested recounts that were never entered.
ALTER TABLE "inventory_count_lines"
  ADD COLUMN "recount_missed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "posted_unit_value" DECIMAL(12,4),
  ADD COLUMN "posted_value_source" "StockAdjustmentValueSource";
