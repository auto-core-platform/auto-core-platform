-- AUT-4352: optional net fixed price per labor operation (0 = free of charge).
ALTER TABLE "labor_operations"
  ADD COLUMN "fixed_price_net" DECIMAL(10,2),
  ADD COLUMN "fixed_price_follows_price_group" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "labor_operations"
  ADD CONSTRAINT "labor_operations_fixed_price_net_check" CHECK ("fixed_price_net" >= 0);

ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "is_fixed_price" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "invoice_items"
  ADD COLUMN "is_fixed_price" BOOLEAN NOT NULL DEFAULT false;
