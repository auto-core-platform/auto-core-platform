-- AUT-4622: own time for bringing the car, separate from the start of the work.
ALTER TABLE "sites" ADD COLUMN "bring_time_default" TEXT;
ALTER TABLE "sites" ADD COLUMN "bring_limit_per_quarter" INTEGER;

ALTER TABLE "workshop_orders" ADD COLUMN "bring_at" TIMESTAMP(3);
ALTER TABLE "workshop_orders" ADD COLUMN "bring_at_manual" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "workshop_orders" ADD COLUMN "customer_waits" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "workshop_orders" ADD COLUMN "key_drop" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "idx_workshop_orders_bring_at" ON "workshop_orders"("tenant_id", "site_id", "bring_at");
