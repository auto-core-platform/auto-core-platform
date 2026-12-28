-- AUT-3723: optional ordering and delivery data of a supplier.
ALTER TABLE "vendors"
  ADD COLUMN "delivery_lead_days" INTEGER,
  ADD COLUMN "order_cutoff_time" TEXT,
  ADD COLUMN "order_portal_url" TEXT,
  ADD COLUMN "extra_addresses" JSONB NOT NULL DEFAULT '[]';
