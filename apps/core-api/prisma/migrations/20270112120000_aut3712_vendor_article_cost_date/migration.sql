-- AUT-3712: the supplier's last purchase price keeps the date it was set.
ALTER TABLE "vendor_articles" ADD COLUMN "last_cost_at" TIMESTAMP(3);
