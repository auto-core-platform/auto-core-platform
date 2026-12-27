-- AUT-3294: whether the supplier still has an outdated version of a sent order.
ALTER TABLE "purchase_orders"
  ADD COLUMN "supplier_change_pending" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "supplier_change_since" TIMESTAMP(3),
  ADD COLUMN "supplier_informed_at" TIMESTAMP(3);
